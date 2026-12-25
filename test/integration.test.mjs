import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { once } from 'node:events';
import { startHost } from '../src/host.mjs';
import { loadConfig } from '../src/config.mjs';
import { e2eKey } from '../src/e2e.mjs';
import { acquireLock, sessionKey } from '../src/locks.mjs';
import { socket, until, delay } from './helpers.mjs';
import { VIDEO_CHUNK_BYTES, videoMessage } from '../web/videos.js';

test('host shutdown closes a browser preconnect without waiting for HTTP headers', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-remote-preconnect-'));
  const host = await startHost({ dir, port: 0, roots: [] });
  const preconnect = connect(host.http.address().port, '127.0.0.1');
  t.after(async () => { preconnect.destroy(); await host.close(); rmSync(dir, { recursive: true, force: true }); });
  await once(preconnect, 'connect');
  const disconnected = once(preconnect, 'close');
  await Promise.race([
    host.close(),
    delay(1000).then(() => assert.fail('Shutdown waited for a speculative browser connection'))
  ]);
  await disconnected;
});

test('two live sessions stay independent; history, ownership, dedup and disconnect work', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-remote-host-'));
  const config = loadConfig(dir);
  const host = await startHost({ dir, config, port: 0, roots: [] });
  const port = host.http.address().port, base = 'ws://127.0.0.1:' + port;
  const sockets = [], locks = [];
  t.after(async () => { sockets.forEach(ws => ws.terminate()); locks.forEach(lock => lock.release()); await host.close(); rmSync(dir, { recursive: true, force: true }); });
  const client = await socket(base + '/ws', config.clientToken, 'http://127.0.0.1:' + port);
  sockets.push(client.ws); await until(() => client.messages.find(x => x.type === 'ready'));
  assert.deepEqual((await client.request('ping')).value, { pong: true });
  const agents = [];
  for (const title of ['Session A', 'Session B']) {
    const file = join(dir, title + '.jsonl'); writeFileSync(file, '');
    const id = sessionKey(file), instanceId = randomUUID();
    const lock = acquireLock(join(dir, 'locks'), id, { file, instanceId }); locks.push(lock);
    const agent = await socket(base + '/bridge', config.bridgeToken); sockets.push(agent.ws);
    agent.ws.send(JSON.stringify({ type: 'register', owner: lock.owner, state: { id, file, instanceId, cwd: dir, title, status: 'working', messages: [], tools: [], revision: 0, updatedAt: Date.now() } }));
    agents.push({ ...agent, id, owner: lock.owner });
  }
  await until(() => host.service.live.size === 2);
  assert.equal((await client.request('watch', { sessionId: agents[0].id })).ok, true);
  assert.equal((await client.request('watch', { sessionId: agents[1].id })).ok, true);
  assert.equal(host.service.read(agents[0].id).status, 'working');
  const skill = '<skill name="code-review" location="/skills/SKILL.md">\nPrivate instructions\n</skill>\n\nReview PR #26';
  agents[0].ws.send(JSON.stringify({ type: 'snapshot', state: { ...host.service.read(agents[0].id),
    title: skill.replace(/\s+/g, ' ').slice(0, 79) + '…', messages: [{ id: 'skill', role: 'user', text: skill }], revision: 1 } }));
  await until(() => host.service.read(agents[0].id).revision === 1);
  assert.equal(host.service.read(agents[0].id).title, 'Review PR #26');
  const listed = (await client.request('list')).value.sessions.find(item => item.id === agents[0].id);
  assert.equal(listed.title, 'Review PR #26');
  assert.equal(listed.preview, 'Review PR #26');
  const requestId = randomUUID();
  const packet = { op: 'command', id: requestId, sessionId: agents[1].id, command: { type: 'prompt', text: 'hello B' } };
  client.ws.send(JSON.stringify(packet));
  const command = await until(() => agents[1].messages.find(x => x.type === 'command'));
  assert.equal(agents[0].messages.filter(x => x.type === 'command').length, 0);
  const reconnected = await socket(base + '/ws', config.clientToken, 'http://127.0.0.1:' + port);
  sockets.push(reconnected.ws);
  const ready = await until(() => reconnected.messages.find(x => x.type === 'ready'));
  assert.equal(ready.supportsCommandResults, true);
  const receipt = reconnected.request('commandResult', { sessionId: agents[1].id, requestId });
  // Re-registration must keep this socket's in-flight acknowledgement; another terminal cannot claim it.
  agents[1].ws.send(JSON.stringify({ type: 'register', owner: agents[1].owner, state: { ...host.service.read(agents[1].id), revision: 1 } }));
  await until(() => host.service.read(agents[1].id).revision === 1);
  agents[0].ws.send(JSON.stringify({ type: 'result', id: command.id, ok: true, value: { accepted: false } }));
  agents[0].ws.send(JSON.stringify({ type: 'snapshot', state: { ...host.service.read(agents[0].id), revision: 2 } }));
  await until(() => host.service.read(agents[0].id).revision === 2);
  assert.equal(client.messages.some(x => x.type === 'response' && x.id === requestId), false);
  agents[1].ws.send(JSON.stringify({ type: 'result', id: command.id, ok: true, value: { accepted: true } }));
  assert.deepEqual((await receipt).value, { ok: true, value: { accepted: true } });
  const missing = await reconnected.request('commandResult', { sessionId: agents[1].id, requestId: 'never-sent' });
  assert.equal(missing.ok, false); assert.match(missing.error, /unknown/);
  await until(() => client.messages.find(x => x.id === requestId && x.type === 'response'));
  client.ws.send(JSON.stringify(packet));
  await until(() => client.messages.filter(x => x.id === requestId && x.type === 'response').length === 2);
  assert.equal(agents[1].messages.filter(x => x.type === 'command').length, 1);
  const lost = client.request('command', { sessionId: agents[0].id, command: { type: 'prompt', text: 'disconnect before acknowledgement' } });
  await until(() => agents[0].messages.find(x => x.type === 'command'));
  agents[0].ws.close();
  assert.match((await lost).value.error, /disconnected; delivery outcome may be unknown/);
  await until(() => host.service.read(agents[0].id).status === 'disconnected');
  const response = await client.request('command', { sessionId: agents[0].id, command: { type: 'abort' } });
  assert.equal(response.value.ok, false);
  const auth = await socket(base + '/ws', 'incorrect', 'http://127.0.0.1:' + port); sockets.push(auth.ws);
  await until(() => auth.ws.readyState === 3);
  assert.equal(auth.messages.some(x => x.type === 'sessions'), false);
  await assert.rejects(() => socket(base + '/ws', config.clientToken, 'https://evil.example'));
  const staticPage = await fetch('http://127.0.0.1:' + port + '/');
  assert.equal(staticPage.status, 200);
  assert.match(staticPage.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(staticPage.headers.get('content-encoding'), 'gzip');
  assert.match(await staticPage.text(), /<title>Pi Remote<\/title>/);
  const cached = await fetch('http://127.0.0.1:' + port + '/', { headers: { 'If-None-Match': staticPage.headers.get('etag') } });
  assert.equal(cached.status, 304);
  const timeoutId = randomUUID(), timedOut = host.service.command(agents[1].id, timeoutId, { type: 'prompt', text: 'no acknowledgement' });
  await until(() => agents[1].messages.find(x => x.type === 'command' && x.requestId === timeoutId));
  const outcome = await timedOut;
  assert.equal(outcome.ok, false);
  assert.match(outcome.error, /acknowledgement timed out; delivery may have occurred/);
  assert.deepEqual((await reconnected.request('commandResult', { sessionId: agents[1].id, requestId: timeoutId })).value, outcome);
});

test('session pins persist before publication and do not override project recency', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-remote-pins-')), pins = join(dir, 'pinned-sessions.json');
  const seed = (name, cwd, time) => {
    const file = join(dir, name + '.jsonl');
    writeFileSync(file, JSON.stringify({ type: 'session', id: name, cwd, timestamp: new Date(time).toISOString() }) + '\n');
    return sessionKey(file);
  };
  const id = seed('older', '/projects/app', 1000), newer = seed('newer', '/projects/app', 2000), other = seed('other', '/projects/other', 3000);
  const config = loadConfig(dir), host = await startHost({ dir, config, port: 0, roots: [dir], relayUrl: '' });
  let client;
  t.after(async () => { try { chmodSync(dir, 0o700); } catch {} client?.ws.terminate(); await host.close(); rmSync(dir, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${host.http.address().port}`;
  client = await socket(origin.replace('http:', 'ws:') + '/ws', config.clientToken, origin);
  const pin = pinned => client.request('pin', { sessionId: id, pinned });
  for (const pinned of [true, false]) {
    assert.equal((await pin(pinned)).ok, true);
    chmodSync(dir, 0o500);
    let result;
    try { result = await pin(!pinned); } finally { chmodSync(dir, 0o700); }
    assert.equal(result.ok, false);
    assert.equal(result.error, 'Could not save pinned sessions. Try again.');
    const list = await client.request('list', { query: '/projects/app' });
    assert.equal(list.value.sessions.find(row => row.id === id).pinned, pinned);
    assert.equal(list.value.sessions[0].id, pinned ? id : newer);
    assert.deepEqual(JSON.parse(readFileSync(pins, 'utf8')), pinned ? [id] : []);
    assert.deepEqual((await client.request('projects')).value, [
      { cwd: '/projects/other', sessionId: other }, { cwd: '/projects/app', sessionId: newer }
    ]);
  }
});

test('session pages and search stay bounded on initial load, updates and reconnect', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-remote-pages-'));
  const config = loadConfig(dir), host = await startHost({ dir, config, port: 0, roots: [] });
  const clients = [];
  t.after(async () => { clients.forEach(client => client.ws.terminate()); await host.close(); rmSync(dir, { recursive: true, force: true }); });
  for (let i = 0; i < 675; i++) host.service.catalog.set(String(i), {
    id: String(i), title: `Task ${i}`, cwd: i === 674 ? '/projects/needle' : '/projects/app',
    status: i < 3 ? 'idle' : 'saved', updatedAt: i, messages: []
  });
  const port = host.http.address().port;
  const connect = async () => {
    const client = await socket(`ws://127.0.0.1:${port}/ws`, config.clientToken, `http://127.0.0.1:${port}`);
    clients.push(client); return client;
  };
  const client = await connect();
  const initial = await until(() => client.messages.find(x => x.type === 'sessions'));
  assert.equal(initial.sessions.length, 20);
  assert.equal(initial.total, 675);
  assert.equal(initial.matched, 675);
  assert.equal(initial.offset, 0);
  assert.deepEqual(initial.sessions.slice(0, 3).map(x => x.id), ['674', '673', '672']);
  const second = (await client.request('list', { offset: 20 })).value;
  assert.equal(second.sessions.length, 20);
  assert.equal(second.offset, 20);
  assert.equal(second.sessions.some(x => initial.sessions.some(y => x.id === y.id)), false);
  host.service.emit('list');
  const update = await until(() => client.messages.find(x => x.type === 'sessions' && x.offset === 20));
  assert.deepEqual(update.sessions, second.sessions);
  // Scroll windows send only rows the phone does not already have.
  const window = (await client.request('list', { limit: 40 })).value;
  assert.equal(window.reset, true); assert.equal(window.changes.length, 40); assert.equal(window.matched, 675);
  const more = (await client.request('list', { limit: 60 })).value;
  assert.equal(more.reset, false); assert.deepEqual(more.removed, []);
  assert.deepEqual(more.changes.map(x => x.id), Array.from({ length: 20 }, (_, i) => String(634 - i)));
  const pushes = () => client.messages.filter(x => x.type === 'sessions' && x.changes);
  host.service.catalog.get('650').title = 'Renamed';
  host.service.emit('list');
  await until(() => pushes().length === 1);
  assert.deepEqual(pushes()[0].changes.map(x => x.title), ['Renamed']); assert.deepEqual(pushes()[0].removed, []);
  host.service.emit('list');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(pushes().length, 1); // Nothing changed, nothing sent.
  host.service.catalog.get('651').updatedAt = -1; // Sinks out of the window; the next row moves in.
  host.service.emit('list');
  await until(() => pushes().length === 2);
  assert.deepEqual(pushes()[1].removed, ['651']); assert.deepEqual(pushes()[1].changes.map(x => x.id), ['614']);
  const search = (await client.request('list', { query: ' NEEDLE ' })).value;
  assert.equal(search.total, 675); assert.equal(search.matched, 1);
  assert.deepEqual(search.sessions.map(x => x.id), ['674']);
  const empty = (await client.request('list', { query: 'missing' })).value;
  assert.equal(empty.sessions.length, 0);
  assert.equal(empty.matched, 0);
  const last = (await client.request('list', { offset: 660 })).value;
  assert.equal(last.sessions.length, 15);
  for (let i = 650; i < 675; i++) host.service.catalog.delete(String(i));
  const clamped = (await client.request('list', { offset: 660 })).value;
  assert.equal(clamped.offset, 640); assert.equal(clamped.requestOffset, 660);
  assert.equal(clamped.sessions.length, 10);
  for (const options of [{ offset: -1 }, { offset: 1.5 }, { offset: '20' }, { limit: 0 }, { limit: '40' }, { limit: 20, query: {} }, { query: {} }, { query: 'a'.repeat(501) }]) {
    assert.equal((await client.request('list', options)).ok, false);
  }
  const reconnected = await connect();
  assert.equal((await until(() => reconnected.messages.find(x => x.type === 'sessions'))).sessions.length, 20);
});

test('actual extension registers, reattaches after host restart and releases ownership on shutdown', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-remote-extension-'));
  const oldHome = process.env.PI_REMOTE_HOME;
  process.env.PI_REMOTE_HOME = dir;
  const config = loadConfig(dir);
  let host = await startHost({ dir, config, port: 0, roots: [] });
  config.port = host.http.address().port;
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config));
  const file = join(dir, 'session.jsonl'); writeFileSync(file, '');
  const handlers = new Map(), prompts = [], branch = [];
  let sessionName = 'Extension test', modelChanges = 0, rejectModel = false, thinkingLevel = 'medium', thinkingChanges = 0;
  const models = [
    { provider: 'test', id: 'first', name: 'First', headers: { Authorization: 'private' }, baseUrl: 'https://private.example' },
    { provider: 'test', id: 'org/second', name: 'Second' }
  ];
  const pi = {
    on(name, handler) { const list = handlers.get(name) || []; list.push(handler); handlers.set(name, list); },
    registerCommand() {}, registerTool() {}, getSessionName() { return sessionName; },
    setSessionName(name) { sessionName = name; },
    async setModel(model) { if (rejectModel) return false; modelChanges++; ctx.model = model; await emit('model_select', { type: 'model_select', model }); return true; },
    getThinkingLevel() { return thinkingLevel; },
    setThinkingLevel(level) { thinkingChanges++; thinkingLevel = level === 'max' ? 'high' : level; },
    getCommands() { return [
      { name: 'review', description: 'Review changes', source: 'extension', sourceInfo: { path: '/private/extension.ts' } },
      { name: 'skill:debug', description: 'Debug a failure', source: 'skill' },
      { name: 'summarize', description: 'Summarize changes', source: 'prompt' }
    ]; },
    sendUserMessage(text, options) { prompts.push({ text, options }); }
  };
  const ctx = { cwd: dir, sessionManager: { getSessionFile: () => file, getSessionId: () => 'pi-id', getBranch: () => branch },
    model: models[0], modelRegistry: { getAvailable: () => models },
    ui: { notify() {}, setStatus() {} }, abort() {} };
  const emit = async (name, event = {}) => { for (const handler of handlers.get(name) || []) await handler(event, ctx); };
  t.after(async () => {
    await emit('session_shutdown'); await host.close();
    if (oldHome === undefined) delete process.env.PI_REMOTE_HOME; else process.env.PI_REMOTE_HOME = oldHome;
    rmSync(dir, { recursive: true, force: true });
  });
  const extension = (await import('../extension/index.ts')).default;
  extension(pi);
  await emit('session_start');
  await until(() => host.service.live.size === 1);
  const id = sessionKey(file);
  for (const [type, status] of [
    ['ui_prompt_start', 'waiting'], ['ui_prompt_end', 'idle'],
    ['session_before_compact', 'working'], ['ui_prompt_start', 'waiting'], ['ui_prompt_end', 'working'], ['session_compact_failed', 'idle'],
    ['agent_start', 'working'], ['ui_prompt_start', 'waiting'], ['ui_prompt_end', 'working'], ['agent_end', 'idle']
  ]) {
    await emit(type, { type });
    await until(() => host.service.read(id).status === status);
    assert.equal(host.service.list().sessions.find(session => session.id === id).status, status);
  }
  await emit('model_select', { type: 'model_select', model: { provider: 'openai', id: 'o3' } });
  await emit('thinking_level_select', { type: 'thinking_level_select', level: 'high' });
  await until(() => host.service.read(id).model === 'openai/o3' && host.service.read(id).thinkingLevel === 'high');
  const result = await host.service.command(id, randomUUID(), { type: 'followUp', text: 'do this next' });
  assert.equal(result.ok, true);
  assert.deepEqual(prompts, [{ text: 'do this next', options: { deliverAs: 'followUp', expandPromptTemplates: true } }]);
  assert.deepEqual(await host.service.getCommands(id), [
    { name: 'review', description: 'Review changes', source: 'extension' },
    { name: 'skill:debug', description: 'Debug a failure', source: 'skill' },
    { name: 'summarize', description: 'Summarize changes', source: 'prompt' },
    { name: 'new', description: 'Start a new session in this project', source: 'remote' },
    { name: 'model', description: 'Switch model for this session', source: 'remote' },
    { name: 'compact', description: 'Summarize earlier messages to free context', source: 'remote' }
  ]);
  const client = await socket('ws://127.0.0.1:' + config.port + '/ws', config.clientToken, 'http://127.0.0.1:' + config.port, e2eKey(config));
  t.after(() => client.ws.terminate());
  assert.deepEqual((await client.request('models', { sessionId: id })).value, { current: 'test/first', models: [
    { provider: 'test', id: 'first', name: 'First' }, { provider: 'test', id: 'org/second', name: 'Second' }
  ] });
  const modelRequest = randomUUID(), modelCommand = { type: 'setModel', provider: 'test', modelId: 'org/second' };
  assert.equal((await host.service.command(id, modelRequest, modelCommand)).ok, true);
  assert.equal((await host.service.command(id, modelRequest, modelCommand)).ok, true);
  assert.equal(modelChanges, 1);
  assert.equal(host.service.read(id).model, 'test/org/second');
  assert.equal(host.service.read(id).thinkingLevel, 'medium');
  assert.equal((await host.service.command(id, randomUUID(), { ...modelCommand, modelId: 'unknown' })).ok, false);
  const thinkingCommand = { type: 'setThinkingLevel', level: 'max' }, thinkingRequest = randomUUID();
  assert.deepEqual(await host.service.command(id, thinkingRequest, thinkingCommand), { ok: true, value: { thinkingLevel: 'high' } });
  await host.service.command(id, thinkingRequest, thinkingCommand);
  assert.equal(thinkingChanges, 1);
  await emit('agent_start', { type: 'agent_start' });
  await until(() => host.service.read(id).thinkingLevel === 'high' && host.service.read(id).status === 'working');
  assert.equal(host.service.read(id).model, 'test/org/second');
  assert.equal(prompts.length, 1);
  const priorLevel = thinkingLevel;
  const thinkingResponse = await client.request('command', { sessionId: id, command: { type: 'setThinkingLevel', level: 'invalid' } });
  assert.equal(thinkingResponse.ok, false);
  assert.equal(thinkingLevel, priorLevel);
  rejectModel = true;
  assert.match((await host.service.command(id, randomUUID(), { ...modelCommand, modelId: 'first' })).error, /authentication/);
  assert.equal(host.service.read(id).model, 'test/org/second');
  for (const text of ['/review src', '/skill:debug failure', '/summarize']) {
    assert.equal((await host.service.command(id, randomUUID(), { type: 'prompt', text })).ok, true);
    assert.deepEqual(prompts.at(-1), { text, options: { deliverAs: 'steer', expandPromptTemplates: true } });
  }
  const sent = prompts.length;
  for (const text of ['/settings', '/model test', '/']) {
    await assert.rejects(() => host.service.command(id, randomUUID(), { type: 'prompt', text }), /terminal|Choose a command/);
  }
  assert.equal(prompts.length, sent);
  const images = [{ type: 'image', mimeType: 'image/png', data: Buffer.alloc(10 * 1024 * 1024).toString('base64') }];
  const imageCommand = { type: 'prompt', text: 'Look here', images };
  const bridge = host.service.live.get(id).state;
  bridge.supportsImages = false;
  assert.match((await host.service.command(id, randomUUID(), imageCommand)).error, /Restart this Pi terminal/);
  assert.equal(prompts.length, sent);
  bridge.supportsImages = true;
  const limit = bridge.maxImageBytes;
  delete bridge.maxImageBytes;
  assert.match((await host.service.command(id, randomUUID(), imageCommand)).error, /Restart this Pi terminal/);
  bridge.maxImageBytes = limit;
  assert.equal((await client.request('command', { sessionId: id, command: imageCommand })).value.ok, true);
  assert.deepEqual(prompts.at(-1), { text: [{ type: 'text', text: 'Look here' }, ...images], options: { deliverAs: 'steer', expandPromptTemplates: true } });
  const { uploadId } = (await client.request('upload', { image: images[0] })).value;
  const staged = { ...imageCommand, images: [{ type: 'image', uploadId }] };
  assert.equal((await client.request('command', { sessionId: id, command: staged })).value.ok, true);
  assert.deepEqual(prompts.at(-1).text, [{ type: 'text', text: 'Look here' }, ...images]);
  assert.match((await client.request('command', { sessionId: id, command: staged })).error, /expired/);
  assert.equal((await host.service.command(id, randomUUID(), { ...imageCommand, type: 'followUp', text: '' })).ok, true);
  assert.deepEqual(prompts.at(-1), { text: images, options: { deliverAs: 'followUp', expandPromptTemplates: true } });
  const original = Buffer.alloc(VIDEO_CHUNK_BYTES * 2 + 7, 123);
  const video = (await client.request('videoStart', { file: { name: 'screen recording.mov', type: 'video/quicktime', size: original.length } })).value;
  for (let offset = 0; offset < original.length; offset += VIDEO_CHUNK_BYTES) {
    assert.equal((await client.request('videoChunk', { uploadId: video.uploadId, offset,
      data: original.subarray(offset, offset + VIDEO_CHUNK_BYTES).toString('base64') })).ok, true);
  }
  const { path: videoPath } = (await client.request('videoFinish', video)).value;
  assert.deepEqual(readFileSync(videoPath), original);
  const videoCommand = { type: 'prompt', text: '', videos: [video.uploadId] };
  assert.equal((await client.request('command', { sessionId: id, command: videoCommand })).value.ok, true);
  assert.deepEqual(prompts.at(-1), { text: videoMessage('', [videoPath]), options: { deliverAs: 'steer', expandPromptTemplates: true } });
  await client.request('videoDiscard', video);
  assert.deepEqual(readFileSync(videoPath), original, 'sent original is retained');
  await emit('message_start', { type: 'message_start', message: { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'streamed' }] } });
  await until(() => host.service.read(id).messages.some(x => x.text === 'streamed'));
  sessionName = undefined;
  branch.push({ type: 'message', message: { role: 'user', content: 'Please review bonus claim reconciliation' } });
  ctx.model = { id: 'test-model' };
  ctx.modelRegistry = { streamSimple: () => ({ result: async () => ({ stopReason: 'stop', content: [{ type: 'text', text: 'Review bonus claim reconciliation' }] }) }) };
  await emit('agent_end', { type: 'agent_end' });
  await until(() => host.service.list().sessions[0].title === 'Review bonus claim reconciliation');
  sessionName = 'My manual task title';
  await emit('agent_start', { type: 'agent_start' });
  await until(() => host.service.list().sessions[0].title === 'My manual task title');
  const retryTimestamp = Date.now(), failedReply = { role: 'assistant', timestamp: retryTimestamp, content: [], stopReason: 'error', errorMessage: 'Private network error' };
  branch.push({ type: 'message', id: 'bridge-failed-reply', message: failedReply });
  await emit('message_end', { type: 'message_end', message: failedReply });
  await emit('agent_end', { type: 'agent_end' });
  branch.push({ type: 'context_edit', targetId: 'bridge-failed-reply', replacement: null });
  await until(() => host.service.read(id).retrying === true);
  assert.equal(host.service.read(id).status, 'working');
  assert.equal(host.service.read(id).messages.at(-1).retryAttempt, true);
  await emit('agent_start', { type: 'agent_start' });
  await emit('message_end', { type: 'message_end', message: { role: 'assistant', timestamp: retryTimestamp + 1, content: 'Recovered terminal reply', stopReason: 'stop' } });
  await emit('agent_end', { type: 'agent_end' }); await emit('agent_settled', { type: 'agent_settled' });
  await until(() => host.service.read(id).status === 'idle' && host.service.read(id).retrying === false);
  await host.close();
  host = await startHost({ dir, config, roots: [] });
  await until(() => host.service.live.has(id));
  assert.deepEqual(readFileSync(videoPath), original, 'video survives host restart');
  assert.equal(host.service.live.get(id).worker, undefined, 'A terminal keeps ownership across host restarts');
  assert.equal(host.service.read(id).supportsImages, true);
  assert.equal((await host.service.command(id, randomUUID(), imageCommand)).ok, true);
  assert.deepEqual(prompts.at(-1), { text: [{ type: 'text', text: 'Look here' }, ...images], options: { deliverAs: 'steer', expandPromptTemplates: true } });
  await emit('session_shutdown');
  assert.throws(() => readFileSync(join(dir, 'locks', id + '.json')), /ENOENT/);
});
