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

export function attachClient(socket, service, { pairing } = {}) {
  let selected, previous, inspection;
  const voice = new VoiceSession({ ...service.voiceOptions, emit: event => send(socket, { type: 'voice', ...event }) });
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
  // Images staged before send live only as long as this socket; the phone falls back to inline data.
  const uploads = new Map(), videos = new VideoUploads(service.dir);
  let uploadBytes = 0;
  const withCheckin = state => state.id === service.assistant.id ? { ...state, assistant: service.assistant.checkin() } : state;
  const onList = () => {
    if (selected && selected === service.assistant.id) onState(selected);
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
    if ((selected === service.assistant.id || selected === id || previous?.coordination?.role === 'worker' && previous.coordination.coordinatorId === id) && previous && !stateTimer) stateTimer = setTimeout(() => {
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
  service.on('list', onList); service.on('state', onState);
  protectSocket(socket);
  send(socket, { type: 'ready', supportsPiUpdate: !!service.piUpdate, supportsPairing: !!pairing, supportsUsage: true, supportsHistory: true, supportsImages: true, supportsCommandResults: true, supportsUploads: true, supportsVideos: true, supportsSessionSections: true, supportsRecentAvailability: true, supportsSessionClosing: true, supportsNewPreparation: true, supportsActivityDebug: true, supportsCoordinator: true, supportsWorkerInspection: true, supportsVoice: true, voiceInput: 'webrtc-buffered', supportsAssistant: true, assistantId: service.assistant.id, pushKey: service.assistant.push?.publicKey, blankDir: service.blankDir }); send(socket, { type: 'sessions', ...list(listOptions) });
  socket.on('message', async raw => {
    let message;
    try {
      message = parseObject(raw);
      if (busy >= 8) throw new Error('Too many outstanding requests');
      busy++;
      try {
        let value;
        if (message.op === 'ping' || message.op === 'viewing') {
          if (message.viewingSessionId !== undefined) service.assistant.viewing(socket, message.viewingSessionId);
          else if (message.op === 'viewing') throw new Error('Expected a viewed session or null.');
          value = message.op === 'ping' ? { pong: true } : { viewing: message.viewingSessionId };
        } else if (message.op === 'voiceStart') {
          const state = voiceState(message.sessionId);
          value = await voice.start({ id: message.voiceId, sessionId: message.sessionId, model: state.model, format: message.format, sdp: message.sdp });
        } else if (message.op === 'voiceCancel') {
          if (typeof message.voiceId !== 'string') throw new Error('Invalid dictation id.');
          voice.cancel(message.voiceId);
        } else if (message.op === 'activityDebug') {
          if (!Array.isArray(message.records) || !message.records.length || message.records.length > 20) throw new Error('Invalid activity diagnostics');
          const now = Date.now(), budget = Math.min(40, debugBudget + (now - debugBudgetAt) / 1000);
          if (message.records.length > budget) throw new Error('Activity diagnostics are rate limited');
          value = writeActivityDebug(service.dir, message.records);
          debugBudget = budget - message.records.length; debugBudgetAt = now;
        } else if (message.op === 'pairingCode' && pairing) value = pairing.issue();
        else if (message.op === 'piUpdateStatus' && service.piUpdate) value = await service.piUpdate.status();
        else if (message.op === 'piUpdateInstall' && service.piUpdate) value = await service.piUpdate.update(message.version);
        else if (message.op === 'projects') value = service.projects();
        else if (message.op === 'prepareNew') value = await service.prepareNew(message.sessionId);
        else if (message.op === 'pin') value = service.pin(message.sessionId, message.pinned);
        else if (message.op === 'closeSession') value = service.setClosed(message.sessionId, message.closed);
        else if (message.op === 'list') value = message.limit === undefined ? list(message) : scroll.request(message);
        else if (message.op === 'watch') {
          const generation = ++watchGeneration;
          if (selected !== message.sessionId) { clearInspection(); voice.cancel(); }
          selected = message.sessionId; previous = undefined;
          clearTimeout(stateTimer); stateTimer = undefined;
          const state = withCheckin(await service.view(selected));
          if (!closed && generation === watchGeneration) {
            version = 0; previous = structuredClone(state);
            send(socket, { type: 'snapshot', sessionId: selected, version, state });
          }
          value = { watching: message.sessionId };
        } else if (message.op === 'inspectWorker') {
          if (message.sessionId === null) clearInspection();
          else {
            const task = service.coordination.taskForSession(message.sessionId);
            if (!task || task.coordinatorId !== selected) throw new Error('This worker does not belong to the selected conversation.');
            clearInspection();
            const current = inspection = { id: task.sessionId, version: 0 };
            const state = await service.view(current.id);
            if (!closed && inspection === current) {
              current.previous = structuredClone(state);
              send(socket, { type: 'workerSnapshot', sessionId: current.id, version: 0, state });
            }
          }
          value = { inspecting: message.sessionId };
        } else if (message.op === 'history') {
          if (message.sessionId !== selected && message.sessionId !== inspection?.id) throw new Error('Select this session before loading history');
          value = await service.history(message.sessionId, message);
        } else if (message.op === 'image') {
          value = await service.getImage(message.sessionId, message.imageId);
        } else if (message.op === 'upload') {
          const [image] = validateImages([message.image]);
          // ponytail: removed drafts stay staged until the socket closes; the cap bounds that leak.
          if (uploads.size >= MAX_IMAGES * 2 || uploadBytes + image.data.length > MAX_IMAGE_BYTES * 3) throw new Error('Too many staged images');
          const uploadId = randomUUID();
          uploads.set(uploadId, image); uploadBytes += image.data.length;
          value = { uploadId };
        } else if (message.op === 'videoRead') {
          if (message.sessionId !== selected || !previous?.messages?.some(item => ['user', 'assistant'].includes(item.role) &&
            splitVideoMessage(item.text, item.role).paths.includes(message.path)) &&
            !await service.historyVideo(selected, message.messageId, message.path)) throw new Error('Video is not attached to this conversation');
          value = await readVideo(service.dir, message.path, message.offset);
        } else if (message.op === 'videoStart') {
          value = videos.start(message.file);
        } else if (message.op === 'videoChunk') {
          value = videos.chunk(message);
        } else if (message.op === 'videoFinish') {
          const { path } = videos.finish(message.uploadId);
          const { poster } = await readVideo(service.dir, path);
          value = { path, poster };
        } else if (message.op === 'videoDiscard') {
          videos.discard(message.uploadId);
        } else if (message.op === 'usage') {
          value = await service.getUsage(message.sessionId, message.includeProvider === true);
        } else if (message.op === 'models') {
          value = await service.getModels(message.sessionId);
        } else if (message.op === 'commands') {
          value = await service.getCommands(message.sessionId);
        } else if (message.op === 'commandResult') {
          value = await service.journal.result(message.sessionId, message.requestId);
        } else if (message.op === 'command') {
          const images = message.command?.images?.map?.(image => {
            if (typeof image?.uploadId !== 'string') return image;
            const staged = uploads.get(image.uploadId);
            if (!staged) throw new Error('Image upload expired. Attach it again.');
            return staged;
          });
          value = await service.command(message.sessionId, message.id, videos.command(images ? { ...message.command, images } : message.command));
          for (const image of message.command?.images || []) {
            const staged = uploads.get(image?.uploadId);
            if (staged) { uploads.delete(image.uploadId); uploadBytes -= staged.data.length; }
          }
        } else if (message.op === 'assistantDraft') {
          if (selected !== service.assistant.id || message.sessionId !== service.assistant.id) throw new Error('Open Miso before changing a draft.');
          value = await service.journal.execute(service.assistant.id, message.id, { type: 'assistantDraft', ...message.action },
            () => service.assistant.draftAction(message.action));
        } else if (message.op === 'pushSubscribe' || message.op === 'pushUnsubscribe') {
          if (!service.assistant.push) throw new Error('Notifications are unavailable on this computer.');
          if (message.op === 'pushSubscribe') value = service.assistant.push.subscribe(message.subscription);
          else if (typeof message.endpoint !== 'string') throw new Error('Invalid push subscription');
          else value = service.assistant.push.unsubscribe(message.endpoint);
        } else if (message.op === 'assistant') {
          value = await service.assistant.open();
        } else if (message.op === 'newCoordinator') {
          value = await service.coordination.create(message.sessionId, message.id);
        } else if (message.op === 'taskAction') {
          value = await service.coordination.action(message.sessionId, message.id, message.action, true);
        } else if (message.op === 'new' || message.op === 'newLikeCurrent') {
          value = await service.newSession(message.sessionId, message.id, message.op === 'newLikeCurrent');
        } else if (message.op === 'newProject') {
          value = await service.newProject(message.id);
        } else if (message.op === 'resume') {
          value = await service.resume(message.sessionId, message.id);
        } else if (message.op === 'answer') {
          value = await service.answer(message.sessionId, message.id, message.answer);
        } else throw new Error('Unsupported operation');
        send(socket, { type: 'response', id: message.id, ok: true, value });
      } finally { busy--; }
    } catch (e) { send(socket, { type: 'response', id: message?.id, ok: false, error: e.message }); }
  });
  socket.once('close', () => {
    closed = true; service.assistant.viewing(socket, null); clearTimeout(listTimer); clearTimeout(stateTimer); clearInspection();
    videos.close(); voice.cancel();
    service.off('list', onList); service.off('state', onState);
  });
}
