import { diffState } from '../web/protocol.js';
import { randomUUID } from 'node:crypto';
import { validateImages, MAX_IMAGES, MAX_IMAGE_BYTES } from '../web/images.js';
import { parseObject, send, protectSocket } from './config.mjs';
import { VideoUploads, readVideo } from './videos.mjs';
import { splitVideoMessage } from '../web/videos.js';
import { writeActivityDebug } from './activity-debug.mjs';
import { VoiceSession } from './voice.mjs';

// Scrolling phones keep the top `limit` rows. They get only rows that changed since the
// last send, so a live update costs one row however far the list was scrolled.
export function sessionWindow(service) {
  let view;
  const changes = () => {
    const { sessions: rows, ...page } = service.list({ query: view.query, limit: view.limit, section: view.section, availability: view.availability });
    const changed = [];
    for (const row of rows) {
      const json = JSON.stringify(row);
      if (view.sent.get(row.id) !== json) { view.sent.set(row.id, json); changed.push(row); }
    }
    const keep = new Set(rows.map(row => row.id)), removed = [...view.sent.keys()].filter(id => !keep.has(id));
    for (const id of removed) view.sent.delete(id);
    const meta = { ...page, limit: view.limit };
    const unchanged = !changed.length && !removed.length && JSON.stringify(meta) === view.meta;
    view.meta = JSON.stringify(meta);
    return { changes: changed, removed, ...meta, unchanged };
  };
  return {
    get active() { return view !== undefined; },
    request({ limit, query = '', section, availability }) {
      if (!Number.isSafeInteger(limit) || limit < 1 || typeof query !== 'string' || query.length > 500 ||
        section !== undefined && !['overview', 'now', 'pinned'].includes(section) ||
        availability !== undefined && !['online', 'offline', 'all', 'none'].includes(availability)) throw new Error('Invalid session page');
      const reset = view?.query !== query || view?.section !== section || view?.availability !== availability;
      if (reset) view = { query, section, availability, sent: new Map() };
      view.limit = limit;
      const { unchanged, ...value } = changes();
      return { reset, ...value };
    },
    // Undefined when the phone already has everything.
    update() { const { unchanged, ...value } = changes(); return unchanged ? undefined : value; }
  };
}

export function attachClient(socket, service, { pairing, coordination, assistant, piUpdate, voicePool, voiceOptions } = {}) {
  let selected, previous, inspection;
  const voice = new VoiceSession({ ...voiceOptions, ...(voicePool ? { pool: voicePool } : {}), emit: event => send(socket, { type: 'voice', ...event }) });
  const voiceState = sessionId => {
    const state = service.read(sessionId);
    if (sessionId !== selected || state.coordination?.role === 'worker' || !state.model?.startsWith('openai-codex/') ||
      !['idle', 'working', 'waiting'].includes(state.status)) throw new Error('Select a live ChatGPT/Codex session to use dictation.');
    return state;
  };
  const clearInspection = () => { clearTimeout(inspection?.timer); inspection = undefined; };
  let version = 0, watchGeneration = 0, listOptions = {};
  const list = options => {
    const page = service.list(options);
    listOptions = { offset: page.offset, query: page.query };
    return page;
  };
  const scroll = sessionWindow(service);
  let busy = 0, closed = false, listTimer, stateTimer;
  let debugBudget = 40, debugBudgetAt = Date.now();
  const uploads = new Map(), videos = new VideoUploads(service.dir);
  let uploadBytes = 0;
  const withCheckin = state => assistant && state.id === assistant.id ? { ...state, assistant: assistant.checkin() } : state;
  const onList = () => {
    if (assistant && selected && selected === assistant.id) onState(selected);
    if (!listTimer) listTimer = setTimeout(() => {
      listTimer = undefined;
      if (closed) return;
      if (!scroll.active) { send(socket, { type: 'sessions', ...list(listOptions) }); return; }
      const update = scroll.update();
      if (update) send(socket, { type: 'sessions', ...update });
    }, 150);
  };
  const onState = id => {
    if (voice.active?.sessionId === id) {
      try { if (voiceState(id).model !== voice.active.model) throw new Error(); }
      catch {
        send(socket, { type: 'voice', id: voice.active.id, sessionId: id, cancelled: true });
        voice.cancel();
      }
    }
    if (inspection?.id === id && inspection.previous && !inspection.timer) {
      const current = inspection;
      current.timer = setTimeout(() => {
        current.timer = undefined;
        if (closed || inspection !== current) return;
        try {
          const state = service.read(id);
          send(socket, { type: 'workerPatch', sessionId: id, version: ++current.version, patch: diffState(current.previous, state) });
          current.previous = structuredClone(state);
        } catch (e) { send(socket, { type: 'workerNotice', sessionId: id, error: e.message }); }
      }, 100);
    }
    if ((assistant && selected === assistant.id || selected === id || previous?.coordination?.role === 'worker' && previous.coordination.coordinatorId === id) && previous && !stateTimer) stateTimer = setTimeout(() => {
      stateTimer = undefined;
      if (closed || !selected) return;
      try {
        const state = withCheckin(service.read(selected));
        if (previous) send(socket, { type: 'patch', sessionId: selected, version: ++version, patch: diffState(previous, state) });
        else send(socket, { type: 'snapshot', sessionId: selected, version: ++version, state });
        previous = structuredClone(state);
      }
      catch (e) { send(socket, { type: 'notice', error: e.message }); }
    }, 100);
  };
  const onIcon = (sessionId, choice) => send(socket, { type: 'sessionIcon', sessionId, choice });
  service.on('sessionIcon', onIcon);
  service.on('list', onList); service.on('state', onState);
  protectSocket(socket);
  send(socket, { type: 'ready', sessionIcons: [...service.sessionIcons], supportsPiUpdate: !!piUpdate, supportsPairing: !!pairing, supportsUsage: true, supportsHistory: true, supportsImages: true, supportsCommandResults: true, supportsUploads: true, supportsVideos: true, supportsSessionSections: true, supportsRecentAvailability: true, supportsSessionClosing: true, supportsNewPreparation: true, supportsActivityDebug: true, supportsCoordinator: !!coordination, supportsWorkerInspection: !!coordination, supportsVoice: true, voiceInput: 'webrtc-buffered', supportsAssistant: !!assistant, assistantId: assistant?.id, pushKey: assistant?.push?.publicKey, blankDir: service.blankDir }); send(socket, { type: 'sessions', ...list(listOptions) });
  const ops = {
    ping(message) {
      if (message.viewingSessionId !== undefined) assistant?.viewing(socket, message.viewingSessionId);
      return { pong: true };
    },
    viewing(message) {
      if (message.viewingSessionId === undefined) throw new Error('Expected a viewed session or null.');
      assistant?.viewing(socket, message.viewingSessionId);
      return { viewing: message.viewingSessionId };
    },
    voiceStart(message) {
      const state = voiceState(message.sessionId);
      return voice.start({ id: message.voiceId, sessionId: message.sessionId, model: state.model, format: message.format, sdp: message.sdp });
    },
    voiceCancel(message) {
      if (typeof message.voiceId !== 'string') throw new Error('Invalid dictation id.');
      voice.cancel(message.voiceId);
    },
    activityDebug(message) {
      if (!Array.isArray(message.records) || !message.records.length || message.records.length > 20) throw new Error('Invalid activity diagnostics');
      const now = Date.now(), budget = Math.min(40, debugBudget + (now - debugBudgetAt) / 1000);
      if (message.records.length > budget) throw new Error('Activity diagnostics are rate limited');
      const value = writeActivityDebug(service.dir, message.records);
      debugBudget = budget - message.records.length; debugBudgetAt = now;
      return value;
    },
    ...(pairing ? { pairingCode: () => pairing.issue() } : {}),
    ...(piUpdate ? {
      piUpdateStatus: () => piUpdate.status(),
      piUpdateInstall: message => piUpdate.update(message.version),
    } : {}),
    projects: () => service.projects(),
    prepareNew: message => service.prepareNew(message.sessionId),
    pin: message => service.pin(message.sessionId, message.pinned),
    sessionIcon: message => service.setSessionIcon(message.sessionId, message.choice, message.onlyIfMissing === true),
    closeSession: message => service.setClosed(message.sessionId, message.closed),
    list: message => message.limit === undefined ? list(message) : scroll.request(message),
    async watch(message) {
      const generation = ++watchGeneration;
      if (selected !== message.sessionId) { clearInspection(); voice.cancel(); }
      selected = message.sessionId; previous = undefined;
      clearTimeout(stateTimer); stateTimer = undefined;
      const state = withCheckin(await service.view(selected));
      if (!closed && generation === watchGeneration) {
        version = 0; previous = structuredClone(state);
        send(socket, { type: 'snapshot', sessionId: selected, version, state });
      }
      return { watching: message.sessionId };
    },
    ...(coordination ? {
      async inspectWorker(message) {
        if (message.sessionId === null) clearInspection();
        else {
          const task = coordination.taskForSession(message.sessionId);
          if (!task || task.coordinatorId !== selected) throw new Error('This worker does not belong to the selected conversation.');
          clearInspection();
          const current = inspection = { id: task.sessionId, version: 0 };
          const state = await service.view(current.id);
          if (!closed && inspection === current) {
            current.previous = structuredClone(state);
            send(socket, { type: 'workerSnapshot', sessionId: current.id, version: 0, state });
          }
        }
        return { inspecting: message.sessionId };
      },
      newCoordinator: message => coordination.create(message.sessionId, message.id),
      taskAction: message => coordination.action(message.sessionId, message.id, message.action, true),
    } : {}),
    history(message) {
      if (message.sessionId !== selected && message.sessionId !== inspection?.id) throw new Error('Select this session before loading history');
      return service.history(message.sessionId, message);
    },
    image: message => service.getImage(message.sessionId, message.imageId),
    upload(message) {
      const [image] = validateImages([message.image]);
      if (uploads.size >= MAX_IMAGES * 2 || uploadBytes + image.data.length > MAX_IMAGE_BYTES * 3) throw new Error('Too many staged images');
      const uploadId = randomUUID();
      uploads.set(uploadId, image); uploadBytes += image.data.length;
      return { uploadId };
    },
    async videoRead(message) {
      if (message.sessionId !== selected || !previous?.messages?.some(item => ['user', 'assistant'].includes(item.role) &&
        splitVideoMessage(item.text, item.role).paths.includes(message.path)) &&
        !await service.historyVideo(selected, message.messageId, message.path)) throw new Error('Video is not attached to this conversation');
      return readVideo(service.dir, message.path, message.offset);
    },
    videoStart: message => videos.start(message.file),
    videoChunk: message => videos.chunk(message),
    async videoFinish(message) {
      const { path } = videos.finish(message.uploadId);
      const { poster } = await readVideo(service.dir, path);
      return { path, poster };
    },
    videoDiscard: message => { videos.discard(message.uploadId); },
    usage: message => service.getUsage(message.sessionId, message.includeProvider === true),
    models: message => service.getModels(message.sessionId),
    commands: message => service.getCommands(message.sessionId),
    commandResult: message => service.journal.result(message.sessionId, message.requestId),
    async command(message) {
      const images = message.command?.images?.map?.(image => {
        if (typeof image?.uploadId !== 'string') return image;
        const staged = uploads.get(image.uploadId);
        if (!staged) throw new Error('Image upload expired. Attach it again.');
        return staged;
      });
      const value = await service.command(message.sessionId, message.id, videos.command(images ? { ...message.command, images } : message.command));
      for (const image of message.command?.images || []) {
        const staged = uploads.get(image?.uploadId);
        if (staged) { uploads.delete(image.uploadId); uploadBytes -= staged.data.length; }
      }
      return value;
    },
    ...(assistant ? {
      assistantDraft(message) {
        if (selected !== assistant.id || message.sessionId !== assistant.id) throw new Error('Open Miso before changing a draft.');
        return service.journal.execute(assistant.id, message.id, { type: 'assistantDraft', ...message.action },
          () => assistant.draftAction(message.action));
      },
      pushSubscribe(message) {
        if (!assistant.push) throw new Error('Notifications are unavailable on this computer.');
        return assistant.push.subscribe(message.subscription);
      },
      pushUnsubscribe(message) {
        if (!assistant.push) throw new Error('Notifications are unavailable on this computer.');
        if (typeof message.endpoint !== 'string') throw new Error('Invalid push subscription');
        return assistant.push.unsubscribe(message.endpoint);
      },
      assistant: () => assistant.open(),
    } : {}),
    new: message => service.newSession(message.sessionId, message.id, false),
    newLikeCurrent: message => service.newSession(message.sessionId, message.id, true),
    newProject: message => service.newProject(message.id),
    resume: message => service.resume(message.sessionId, message.id),
    answer: message => service.answer(message.sessionId, message.id, message.answer),
  };
  socket.on('message', async raw => {
    let message;
    try {
      message = parseObject(raw);
      if (busy >= 8) throw new Error('Too many outstanding requests');
      busy++;
      try {
        const handler = Object.hasOwn(ops, message.op) ? ops[message.op] : undefined;
        if (!handler) throw new Error('Unsupported operation');
        const value = await handler(message);
        send(socket, { type: 'response', id: message.id, ok: true, value });
      } finally { busy--; }
    } catch (e) { send(socket, { type: 'response', id: message?.id, ok: false, error: e.message }); }
  });
  socket.once('close', () => {
    closed = true; assistant?.viewing(socket, null); clearTimeout(listTimer); clearTimeout(stateTimer); clearInspection();
    videos.close(); voice.cancel();
    service.off('sessionIcon', onIcon);
    service.off('list', onList); service.off('state', onState);
  });
}
