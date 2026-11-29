import { EventEmitter } from 'node:events';
import { readFileSync, statSync, writeFileSync, renameSync, mkdirSync, rmdirSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname, relative, isAbsolute, sep } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { tmpdir, homedir } from 'node:os';
import { discover, isInside, readSession, lastPromptTime } from './catalog.mjs';
import { summary } from './state.mjs';
import { unnamed, sessionGroup, activityOrder, workerRunning } from '../web/protocol.js';
import { sessionKey, canonical } from './locks.mjs';
import { CommandJournal, requestKey, validateCommand, commandList, modelList } from './commands.mjs';
import { HistoryReader } from './history.mjs';
import { WorkerSession, BridgeSession } from './live-session.mjs';
import { Coordinators } from './coordinator.mjs';
import { Assistant } from './assistant.mjs';

function inside(file, dir) {
  const rel = relative(canonical(dir), canonical(file));
  return !!rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function matchesSettings(state, source) {
  return (!source?.model || state?.model === source.model) && (!source?.thinkingLevel || state?.thinkingLevel === source.thinkingLevel);
}

function isHelperSession(state) {
  // Children can have readable names, but keep their generated run directory.
  return /[\\/][a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}[\\/]run-\d+[\\/]session\.jsonl$/i.test(state.file || '') ||
    /^subagent-.+-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}(?:-\d+)?$/i.test(state.title || '');
}

export class SessionService extends EventEmitter {
  constructor({ dir, roots, workerOptions = {}, allowResume = true, assistantDelay }) {
    super(); this.dir = dir; this.roots = roots; this.workerOptions = workerOptions; this.allowResume = allowResume;
    this.live = new Map(); this.catalog = new Map(); this.warnings = []; this.bridges = new WeakMap(); this.starting = new Set();
    this.restoreWarnings = []; this.restoring = new Set(); this.idleBeforeRestart = new Map();
    this.journal = new CommandJournal(join(dir, 'commands'));
    this.historyReader = new HistoryReader();
    // Sessions started without a project each get a folder here; the phone hides these folders' names.
    mkdirSync(join(dir, 'projects'), { recursive: true, mode: 0o700 }); this.blankDir = canonical(join(dir, 'projects'));
    // Scratch sessions in system temp folders are not projects worth offering for a new session.
    this.tempDirs = [...new Set([tmpdir(), '/tmp'].map(canonical))];
    // Pinned sessions sort first for every phone; ids of deleted sessions just never match.
    try { this.pins = new Set(JSON.parse(readFileSync(join(dir, 'pinned-sessions.json'), 'utf8')).filter(id => typeof id === 'string')); }
    catch { this.pins = new Set(); }
    try { this.closedSessions = new Set(JSON.parse(readFileSync(join(dir, 'closed-sessions.json'), 'utf8')).filter(id => typeof id === 'string')); }
    catch { this.closedSessions = new Set(); }
    this.coordination = new Coordinators(this);
    this.assistant = new Assistant(this, { delay: assistantDelay });
    this.scan();
    this.setMaxListeners(50);
    this.timer = setInterval(() => this.scan(), 15000); this.timer.unref();
  }
  scan() {
    const previous = this.catalog, { sessions, warnings } = discover(this.roots);
    if (this.prepared?.item?.prepared) sessions.delete(this.prepared.item.state.id);
    this.catalog = sessions; this.warnings = [...this.restoreWarnings, ...warnings].slice(0, 20);
    for (const [id, saved] of sessions) {
      if (!saved.historyPending || saved.lastPromptAt !== undefined) continue;
      // Large previews are incomplete; keep known metadata until full indexing completes.
      saved.lastPromptAt = previous.get(id)?.lastPromptAt ?? 0;
      saved.title = previous.get(id)?.title ?? saved.title;
      const liveTitle = this.live.get(id)?.state.title;
      this.historyReader.request('metadata', { file: saved.file }).then(value => {
        saved.lastPromptAt = value.lastPromptAt;
        if (!unnamed(value.title)) saved.title = value.title;
        if (this.catalog.get(id) !== saved) return;
        const item = this.live.get(id);
        if (item && !unnamed(saved.title) && (item.state.title === liveTitle || unnamed(item.state.title))) item.syncTitle(saved.title);
        this.emit('list');
      }, error => {
        if (this.stopping) return;
        this.warnings = [...this.warnings, 'Could not read session metadata: ' + error.message].slice(0, 20);
        this.emit('list');
      });
    }
    for (const [id, item] of this.live) {
      const saved = sessions.get(id);
      if (saved && !saved.historyPending) item.syncTitle(saved.title);
    }
    this.emit('list');
  }
  async restore() {
    try {
      const entries = JSON.parse(readFileSync(join(this.dir, 'resume-sessions.json'), 'utf8'));
      if (!Array.isArray(entries) || !entries.every(entry => {
        const id = typeof entry === 'string' ? entry : entry?.id;
        return typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && (entry === id || entry.status === 'idle' && Number.isFinite(entry.lastPromptAt));
      })) throw new Error('Invalid session restore list');
      this.restoreLoaded = true; this.restoring = new Set(entries.map(entry => entry.id ?? entry));
      for (const entry of entries) if (entry.status === 'idle') this.idleBeforeRestart.set(entry.id, entry.lastPromptAt);
      // Cold Pi startups are expensive; do not launch the whole restore list at once.
      for (const id of this.restoring) {
        if (this.stopping) break;
        try { await this.startWorker(id); }
        catch (error) { this.restoreWarnings.push(`Could not restore ${id}: ${error.message}`); }
        finally { this.restoring.delete(id); this.idleBeforeRestart.delete(id); this.emit('list'); }
      }
    } catch (error) {
      if (error.code === 'ENOENT') this.restoreLoaded = true;
      else this.restoreWarnings.push('Could not read session restore list: ' + error.message);
    }
    this.scan();
  }
  list({ offset = 0, limit = 20, query = '', section, availability } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 ||
      section !== undefined && !['overview', 'now', 'pinned'].includes(section) ||
      availability !== undefined && !['online', 'offline', 'all', 'none'].includes(availability)) throw new Error('Invalid session page');
    const requestOffset = offset;
    let { matches, total } = this.matches(query), groups, highlights = [];
    query = query.trim().toLowerCase();
    if (!query) {
      // Keep unused sessions searchable, without counting them as conversations.
      matches = matches.filter(item => {
        const state = this.live.get(item.id)?.state || this.catalog.get(item.id);
        return state.messages?.length || state.tools?.length || state.historyPending || state.historyTruncated || state.error ||
          !unnamed(item.title) || sessionGroup(item) !== 'recent';
      });
      total = matches.length;
    }
    if (section && !query) {
      const now = matches.filter(item => sessionGroup(item) === 'now').sort(activityOrder);
      const pins = matches.filter(item => item.pinned);
      if (section === 'overview') {
        highlights = [...now.slice(0, 3), ...pins.filter(item => sessionGroup(item) !== 'now').slice(0, 3)];
        matches = matches.filter(item => sessionGroup(item) === 'recent');
        if (availability === 'none') matches = [];
        else if (availability && availability !== 'all') matches = matches.filter(item => ['saved', 'disconnected'].includes(item.status) === (availability === 'offline'));
        groups = { now: now.length, pinned: pins.length, recent: matches.length };
      } else matches = section === 'now' ? now : pins;
    }
    offset = Math.min(offset, Math.max(0, Math.ceil(matches.length / limit) - 1) * limit);
    const rows = matches.slice(offset, offset + limit);
    return { sessions: [...highlights, ...rows], total, matched: matches.length, loaded: rows.length, offset, requestOffset, query, section, availability, groups,
      warnings: this.warnings, allowResume: this.allowResume };
  }
  // Child sessions stay searchable and directly addressable, but are not independent conversations.
  matches(query = '', includeHelpers = false) {
    if (typeof query !== 'string' || query.length > 500) throw new Error('Invalid session page');
    query = query.trim().toLowerCase();
    const all = new Map([...this.catalog].map(([id, state]) => [id, { ...summary(state), resumable: this.allowResume, pinned: this.pins.has(id) }]));
    for (const [id, item] of this.live) all.set(id, { ...summary(item.state), resumable: this.allowResume && item.resumable, pinned: this.pins.has(id) });
    const visible = [...all.values()].filter(item => includeHelpers || query || !this.closedSessions.has(item.id) &&
      this.independent(item.id));
    for (const item of visible) {
      if (this.restoring.has(item.id) && ['saved', 'starting'].includes(item.status) && !item.error) {
        const lastPromptAt = this.idleBeforeRestart.get(item.id);
        item.status = lastPromptAt === undefined ? 'restoring' : 'idle';
        if (lastPromptAt !== undefined) item.lastPromptAt = lastPromptAt;
      }
      if (this.closedSessions.has(item.id)) item.closed = true;
      // Lists update independently of the watched conversation, without exposing full task records.
      const coordination = this.coordination.describe(item.id);
      if (coordination?.role === 'coordinator') item.workersWorking = coordination.tasks.filter(workerRunning).length;
    }
    const matches = visible.filter(item => [item.title, item.cwd, item.preview].join(' ').toLowerCase().includes(query))
      .sort((a, b) => b.pinned - a.pinned || b.lastPromptAt - a.lastPromptAt || a.id.localeCompare(b.id));
    return { matches, total: visible.length };
  }
  // Not a worker child, a helper run, or Miso itself.
  independent(id) {
    return id !== this.assistant.id && !this.coordination.taskForSession(id) && !isHelperSession(this.live.get(id)?.state || this.catalog.get(id) || {});
  }
  pin(id, pinned) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || typeof pinned !== 'boolean') throw new Error('Invalid pin');
    if (pinned) this.pins.add(id); else this.pins.delete(id);
    const file = join(this.dir, 'pinned-sessions.json');
    writeFileSync(file + '.tmp', JSON.stringify([...this.pins]), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    this.emit('list');
    return { pinned };
  }
  setClosed(id, closed) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || typeof closed !== 'boolean') throw new Error('Invalid session close');
    if (this.stopping) throw new Error('Pi Remote is stopping');
    if (!this.catalog.has(id) && !this.live.has(id)) throw new Error('Session not found');
    if (this.closedSessions.has(id) === closed) return { closed };
    const next = new Set(this.closedSessions);
    if (closed) next.add(id); else next.delete(id);
    const file = join(this.dir, 'closed-sessions.json');
    try {
      writeFileSync(file + '.tmp', JSON.stringify([...next]), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    } catch { throw new Error('Could not save closed sessions. Try again.'); }
    // Closing only changes list visibility; never delete history or interrupt an agent.
    this.closedSessions = next;
    this.emit('list');
    return { closed };
  }
  // Projects in most-recently-used order. Each names its newest session as the source for `new`.
  projects() {
    const projects = new Map();
    for (const item of this.matches('', true).matches) {
      if (projects.has(item.cwd) || this.tempDirs.some(dir => inside(item.cwd, dir))) continue;
      projects.set(item.cwd, { cwd: item.cwd, sessionId: item.id });
    }
    return [...projects.values()];
  }
  registerSaved(file) {
    if (!isInside(file, this.roots)) throw new Error('Session is outside configured roots');
    const saved = readSession(file);
    this.catalog.set(saved.id, saved);
  }
  read(id) {
    const item = this.live.get(id);
    if (item) return this.coordination.decorate(item.read(() => {
      const { file } = item.state;
      if (!isInside(file, this.roots)) return undefined;
      let saved = this.catalog.get(id);
      if (saved?.updatedAt !== statSync(file).mtimeMs) {
        saved = readSession(file); this.catalog.set(id, saved);
      }
      return saved;
    }));
    const saved = this.catalog.get(id);
    if (!saved) throw new Error('Session not found');
    if (!isInside(saved.file, this.roots)) throw new Error('Session is outside configured roots');
    return this.coordination.decorate(readSession(saved.file));
  }
  async view(id) {
    const state = this.read(id);
    if (!state.historyPending) return state;
    const page = await this.history(id, {});
    const { historyPending, ...meta } = state;
    return { ...meta, messages: page.messages, title: page.title, model: page.model,
      lastPromptAt: page.lastPromptAt, thinkingLevel: page.thinkingLevel, historyTruncated: page.older };
  }
  historySource(id) {
    const state = this.live.get(id)?.state || this.catalog.get(id);
    if (!state?.file || !isInside(state.file, this.roots)) throw new Error('Session not found in configured roots');
    return { file: state.file, tips: this.live.has(id) ? [...state.messages].reverse().map(message => message.id) : undefined };
  }
  history(id, { before, after, expectedTip } = {}) {
    if (before !== undefined && after !== undefined || [before, after, expectedTip].some(cursor => cursor !== undefined &&
      (typeof cursor !== 'string' || !cursor || cursor.length > 512))) throw new Error('Invalid history cursor');
    return this.historyReader.request('page', { ...this.historySource(id), before, after, expectedTip });
  }
  getImage(id, imageId) {
    return this.historyReader.request('image', { ...this.historySource(id), imageId });
  }
  historyVideo(id, messageId, path) {
    if (typeof messageId !== 'string' || messageId.length > 512) return false;
    return this.historyReader.request('video', { ...this.historySource(id), messageId, path });
  }
  register(socket, state, owner) {
    if (!state || !state.file || typeof state.cwd !== 'string') throw new Error('Invalid session registration');
    if (sessionKey(state.file) !== state.id) throw new Error('Session ID does not match file');
    const disk = JSON.parse(readFileSync(join(this.dir, 'locks', state.id + '.json'), 'utf8'));
    if (disk.nonce !== owner?.nonce || disk.instanceId !== state.instanceId || disk.pid !== owner.pid) throw new Error('Session ownership mismatch');
    const current = this.live.get(state.id);
    const bridge = this.bridges.get(socket);
    if (current && !current.resumable && current !== bridge) throw new Error('Session already connected');
    const lastPromptAt = state.lastPromptAt ?? lastPromptTime(state.messages,
      current?.state.lastPromptAt ?? this.catalog.get(state.id)?.lastPromptAt ?? state.updatedAt);
    const item = bridge || new BridgeSession({ ...state, lastPromptAt }, socket, owner, id => this.changed(id));
    this.live.set(state.id, item); this.bridges.set(socket, item);
    socket.sessionId = state.id;
    item.snapshot({ ...state, lastPromptAt }, owner);
  }
  snapshot(socket, state) {
    if (socket.sessionId !== state?.id) throw new Error('Wrong session snapshot');
    const item = this.bridges.get(socket);
    if (!item || this.live.get(state.id) !== item) throw new Error('Session owner changed');
    item.snapshot(state);
  }
  disconnected(socket) {
    this.bridges.get(socket)?.disconnected(); this.bridges.delete(socket);
  }
  result(socket, response) { this.bridges.get(socket)?.result(response); }
  changed(id) { this.emit('state', id); this.emit('list'); }
  async command(id, requestId, input, { taskInternal = false } = {}) {
    const command = validateCommand(input);
    return this.journal.execute(id, requestId, command, async () => {
      const task = this.coordination.beforeCommand(id, command, taskInternal);
      try {
        const value = await this.dispatch(id, requestId, command);
        this.coordination.afterCommand(task, command);
        return value;
      } catch (error) { this.coordination.failedCommand(task); throw error; }
    });
  }
  async getModels(id) {
    const result = await this.dispatch(id, randomUUID(), { type: 'getModels' });
    return { models: modelList(result.models), current: result.current };
  }
  async getCommands(id) {
    const result = await this.dispatch(id, randomUUID(), { type: 'getCommands' });
    return commandList(result.commands, true);
  }
  async getUsage(id, includeProvider = false) {
    const item = this.live.get(id), model = item?.state.model;
    if (includeProvider && item?.state.dialog) throw new Error('Close the active dialog before checking usage.');
    const result = await this.dispatch(id, randomUUID(), { type: 'getUsage', includeProvider });
    if (this.live.get(id) === item && item.state.model === model) {
      item.update({ contextUsage: result.contextUsage });
    }
    return { ...result, model };
  }
  async dispatch(id, requestId, command) {
    if (this.stopping) throw new Error('Pi Remote is stopping');
    const item = this.live.get(id);
    if (!item) throw new Error('Session is not connected. Resume a saved session first.');
    return item.command(command, requestId);
  }
  get managedSessions() {
    return [...this.live.values()].map(item => item.managed).filter(Boolean);
  }
  get busyWorkers() {
    const busy = new Set(this.restoring);
    for (const item of this.managedSessions) if (!item.restartSafe) busy.add(item.id);
    return this.starting.size + busy.size;
  }
  freshWorkerSession(cwd, modelCacheKey, options) {
    return this.workerSession({ cwd, modelCacheKey }, this.coordination.ordinaryOptions(options), true);
  }
  workerSession(meta, workerOptions, discardEmpty = false) {
    return new WorkerSession(meta, {
      dir: this.dir, workerOptions, changed: id => { if (this.live.has(id)) this.changed(id); },
      started: item => { if (!item.prepared) this.live.set(item.state.id, item); },
      lifecycle: event => this.emit('lifecycle', event),
      exited: item => {
        if (item.prepared) return;
        const { id } = item.state;
        this.coordination.exited(id);
        this.scan();
        if (discardEmpty && this.live.get(id) === item && !this.catalog.has(id)) this.live.delete(id);
      },
    });
  }
  freshSource(id, source) {
    if (this.stopping) throw new Error('Pi Remote is stopping');
    if (id === undefined) {
      if (!this.allowResume) throw new Error('Saved-session resume is disabled locally. Start serve without --no-allow-resume to enable it.');
      if (!this.roots.length) throw new Error('No session directory is configured');
      return {};
    }
    source ??= this.read(id);
    if (!this.roots.some(root => inside(source.file, root))) throw new Error('Session is outside configured roots');
    // A saved source starts a host-owned worker, the same as resuming it would.
    if (this.live.get(id)?.resumable ?? true) {
      if (!this.allowResume) throw new Error('Saved-session resume is disabled locally. Start serve without --no-allow-resume to enable it.');
    }
    if (!statSync(source.cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Project directory no longer exists');
    return { cwd: source.cwd, sessionDir: dirname(source.file) };
  }
  freshKey(cwd, sessionDir) {
    if (cwd) cwd = canonical(cwd);
    if (sessionDir) sessionDir = canonical(sessionDir);
    const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
    const hash = createHash('sha256').update(JSON.stringify([cwd || this.blankDir, sessionDir || this.roots[0], this.workerOptions]));
    const files = ['settings.json', 'models.json', 'auth.json', 'mcp.json', 'trust.json'].map(name => join(agentDir, name));
    if (cwd) files.push(...['settings.json', 'models.json', 'mcp.json', 'SYSTEM.md', 'APPEND_SYSTEM.md'].map(name => join(cwd, '.pi', name)));
    const bases = [agentDir];
    for (let dir = cwd || this.blankDir; dir; dir = dirname(dir) === dir ? undefined : dirname(dir)) bases.push(dir);
    for (const dir of bases) for (const name of ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD', 'SYSTEM.md', 'APPEND_SYSTEM.md']) files.push(join(dir, name));
    for (const file of files) {
      hash.update(file);
      try { hash.update(readFileSync(file)); }
      catch (error) { if (!['ENOENT', 'EISDIR'].includes(error.code)) throw error; }
    }
    return hash.digest('hex');
  }
  // A blank session owns a fresh dated folder, even when it was prepared in advance.
  blankTarget() {
    const now = new Date(), pad = n => String(n).padStart(2, '0');
    const name = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    let cwd;
    for (let n = 1; !cwd; n++) {
      const candidate = join(this.blankDir, n === 1 ? name : `${name}-${n}`);
      try { mkdirSync(candidate); cwd = candidate; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    return { cwd, sessionDir: join(this.roots[0], '--' + cwd.replace(/^[\\/]/, '').replace(/[\\/:]/g, '-') + '--') };
  }
  async discardPreparation(entry) {
    await entry?.item?.close();
    if (!entry || entry.claimed) return;
    if (entry.item?.state.file) {
      try { rmSync(entry.item.state.file, { force: true }); }
      catch (error) { console.warn('Could not remove an unused prepared session:', error.message); }
      if (this.catalog.delete(entry.item.state.id)) this.emit('list');
    }
    if (!entry.blank || !entry.target) return;
    for (const dir of [entry.target.sessionDir, entry.target.cwd]) {
      try { rmdirSync(dir); }
      catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) console.warn('Could not remove an unused preparation folder:', error.message); }
    }
  }
  async prepareNew(id) {
    const source = this.freshSource(id), key = this.freshKey(source.cwd, source.sessionDir);
    let entry = this.prepared;
    if (!entry || entry.key !== key || entry.item && !entry.item.worker) {
      const previous = entry;
      entry = { key, blank: id === undefined };
      this.prepared = entry;
      // At most one unclaimed worker is retained; it is never listed or restored as a conversation.
      entry.promise = (async () => {
        await this.discardPreparation(previous);
        if (this.stopping || this.prepared !== entry && !entry.claimed) throw new Error('Session preparation was superseded');
        const target = entry.target = source.cwd ? source : this.blankTarget();
        const item = entry.item = this.freshWorkerSession(target.cwd, key, { ...this.workerOptions, sessionDir: target.sessionDir });
        item.prepared = !entry.claimed;
        await this.initializeFresh(item, target.sessionDir);
        if (item.state.status !== 'idle' || item.state.messages.length) throw new Error('Prepared session is not empty and idle');
        const result = await item.command({ type: 'getModels' });
        entry.models = modelList(result.models);
        return item;
      })().catch(async error => {
        if (this.prepared === entry) this.prepared = undefined;
        if (!entry.claimed) await this.discardPreparation(entry);
        throw error;
      });
    }
    const item = await entry.promise;
    const { model, modelName, thinkingLevel, modelCacheKey } = item.state;
    return { model, modelName, thinkingLevel, modelCacheKey, models: entry.models };
  }
  async newSession(id, requestId, inherit = false) {
    requestKey(requestId);
    if (typeof id !== 'string') throw new Error('Session not found');
    return this.journal.execute(id, requestId, { type: inherit ? 'newLikeCurrent' : 'new' }, async () => {
      const settings = inherit ? await this.view(id) : undefined;
      const { cwd, sessionDir } = this.freshSource(id, settings);
      return this.startFresh(cwd, sessionDir, settings);
    });
  }
  async newProject(requestId) {
    requestKey(requestId);
    return this.journal.execute('new-project', requestId, { type: 'newProject' }, () => {
      this.freshSource();
      return this.startFresh();
    });
  }
  async startFresh(cwd, sessionDir, settings) {
    if (this.stopping) throw new Error('Pi Remote is stopping');
    const key = this.freshKey(cwd, sessionDir), entry = this.prepared;
    let item;
    if (entry?.key === key && (!settings || entry.models && matchesSettings(entry.item?.state, settings))) {
      entry.claimed = true; this.prepared = undefined;
      if (entry.item) entry.item.prepared = false;
      try {
        item = await entry.promise;
        if (!item.worker || item.state.status !== 'idle' || item.state.messages.length) { await item.close(); item = undefined; }
      } catch { await this.discardPreparation(entry); }
    }
    if (!item) {
      if (!cwd) ({ cwd, sessionDir } = this.blankTarget());
      const args = [...(this.workerOptions.args || [])];
      if (settings?.model) args.push('--model', settings.model);
      if (settings?.thinkingLevel) args.push('--thinking', settings.thinkingLevel);
      item = this.freshWorkerSession(cwd, key, { ...this.workerOptions, args, sessionDir });
      await this.initializeFresh(item, sessionDir, settings);
    } else {
      item.prepared = false;
      this.live.set(item.state.id, item); item.notify();
    }
    return { sessionId: item.state.id, state: structuredClone(item.read()) };
  }
  async initializeFresh(item, sessionDir, settings) {
    const { cwd } = item.state, directory = canonical(sessionDir), existing = new Set();
    try { for (const name of readdirSync(directory)) existing.add(name); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    this.starting.add(item);
    try {
      const info = await item.start(info => {
        if (this.stopping) throw new Error('Pi Remote is stopping');
        if (typeof info?.sessionFile !== 'string' || typeof info.sessionId !== 'string') throw new Error('Pi did not provide a new session');
        const file = canonical(info.sessionFile);
        if (!inside(file, sessionDir)) throw new Error('New session is outside configured roots');
        if (existing.has(relative(directory, file).split(sep)[0])) throw new Error('Pi did not provide a fresh session');
        if (!matchesSettings({ model: info.model && `${info.model.provider}/${info.model.id}`, thinkingLevel: info.thinkingLevel }, settings)) {
          throw new Error('Pi could not start a new session with the current model and reasoning effort.');
        }
        return { id: sessionKey(file), file, cwd, piSessionId: info.sessionId };
      });
      item.restore(info);
    } catch (e) { await item.close(); throw e; }
    finally { this.starting.delete(item); }
  }
  async resume(id, requestId) {
    requestKey(requestId);
    return this.journal.execute(id, requestId, { type: 'resume' }, async () => {
      if (!this.allowResume) throw new Error('Saved-session resume is disabled locally. Start serve without --no-allow-resume to enable it.');
      return this.startWorker(id);
    });
  }
  async startWorker(id) {
    if (this.stopping) throw new Error('Pi Remote is stopping');
    const current = this.live.get(id);
    if (current && !current.resumable) return { attached: true };
    const saved = this.catalog.get(id);
    if (!saved || !isInside(saved.file, this.roots)) throw new Error('Saved session not found in configured roots');
    const actual = await this.view(id);
    if (this.stopping) throw new Error('Pi Remote is stopping');
    if (actual.id !== id || !statSync(actual.cwd).isDirectory()) throw new Error('Invalid saved session');
    const options = this.assistant.options(actual, this.workerOptions) ?? this.coordination.options(actual, this.workerOptions);
    const item = this.workerSession(actual, options);
    try {
      const rpcState = await item.start();
      // The saved branch already has image references; get_messages duplicates all base64 over RPC.
      let history = readSession(actual.file);
      if (history.historyPending) {
        const page = await this.history(id, {});
        history = { ...history, messages: page.messages, historyTruncated: page.older };
      }
      item.restore(rpcState, history);
      return { resumed: true };
    } catch (e) { await item.close(); throw e; }
  }
  async handoff(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw Object.assign(new Error('Invalid session ID.'), { code: 'EHANDOFF' });
    if (this.stopping) throw Object.assign(new Error('Pi Remote is stopping. Try again shortly.'), { code: 'EHANDOFF' });
    const item = this.live.get(id);
    if (!item?.managed) throw Object.assign(new Error('This session is not owned by this host. Close its other Pi terminal before resuming here.'), { code: 'EHANDOFF' });
    await item.handoff();
    return { released: true };
  }
  async answer(id, requestId, answer) {
    return this.journal.execute(id, requestId, { type: 'answer', answer }, async () => {
      this.coordination.beforeCommand(id, { type: 'answer' });
      const item = this.live.get(id);
      if (!item) throw new Error('Dialog is no longer active');
      return item.answer(answer);
    });
  }
  async close() {
    if (this.stopping) return;
    clearInterval(this.timer);
    // Preserve live workers and unfinished restores, not historical failed attempts.
    // Terminal bridges reconnect themselves; saved sessions resume on demand.
    const ids = [...new Set([...this.restoring, ...this.managedSessions.map(item => item.id)])];
    if (this.restoreLoaded || this.live.size) {
      const file = join(this.dir, 'resume-sessions.json');
      const entries = ids.map(id => {
        const item = this.live.get(id);
        const lastPromptAt = item?.state.status === 'idle' && item.managed?.restartSafe ? item.state.lastPromptAt :
          !item || item.state.status === 'starting' ? this.idleBeforeRestart.get(id) : undefined;
        return Number.isFinite(lastPromptAt) ? { id, status: 'idle', lastPromptAt } : id;
      });
      writeFileSync(file + '.tmp', JSON.stringify(entries), { mode: 0o600 });
      renameSync(file + '.tmp', file);
    }
    this.stopping = true; this.coordination.close(); this.assistant.close();
    await this.historyReader.close();
    const prepared = this.prepared; this.prepared = undefined;
    const sessions = new Set([...this.live.values(), ...this.starting, prepared?.item].filter(Boolean));
    await Promise.all([...sessions].map(item => item.close()));
    await prepared?.promise.catch(() => {});
    await this.discardPreparation(prepared);
  }
}
