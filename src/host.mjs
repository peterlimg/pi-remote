import { createServer } from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, dataDir, parseObject, equalSecret, send, originAllowed, protectSocket, publicOrigin } from './config.mjs';
import { acquireLock, processExists, unlockDead } from './locks.mjs';
import { SessionService } from './service.mjs';
import { Coordinators } from './coordinator.mjs';
import { Assistant } from './assistant.mjs';
import { rootsFromEnv } from './catalog.mjs';
import { attachClient } from './client-channel.mjs';
import { serveStatic } from './http.mjs';
import { connectRelay } from './relay-client.mjs';
import { acceptSealed, e2eKey } from './e2e.mjs';
import { createPairing } from './pairing.mjs';
import { piUpdater } from './pi-update.mjs';
import { queueHostRestart } from './control.mjs';
import { Push } from './push.mjs';
import { VoicePool } from './voice.mjs';
import { MAX_WS_PAYLOAD } from './shared.mjs';

export async function startHost(options = {}) {
  const dir = options.dir || dataDir(), config = options.config || loadConfig(dir);
  const port = options.port ?? config.port;
  const publicUrl = publicOrigin(options.publicUrl || process.env.PI_REMOTE_PUBLIC_URL || config.publicUrl || 'http://127.0.0.1:' + port);
  const relayUrl = options.relayUrl ?? process.env.PI_REMOTE_RELAY_URL ?? config.relayUrl ?? '';
  let lock;
  const pairing = createPairing(config);
  const voicePool = new VoicePool();
  const voiceOptions = options.voiceOptions;
  const service = new SessionService({ dir, roots: options.roots || rootsFromEnv(), allowResume: options.allowResume, workerOptions: options.workerOptions });
  const piUpdate = options.enablePiUpdate && !process.env.PI_OFFLINE && !process.env.PI_SKIP_VERSION_CHECK
    ? piUpdater(service, { restart: () => queueHostRestart(dir) }) : undefined;
  let push;
  try { push = new Push(dir, options.allowPushEndpoint ? { allowEndpoint: options.allowPushEndpoint } : {}); }
  catch (error) { console.error('Push notifications are unavailable:', error.message); }
  const extensionPaths = {
    sessionExtension: fileURLToPath(new URL('../extension/index.ts', import.meta.url)),
    workerExtension: fileURLToPath(new URL('../extension/worker.mjs', import.meta.url)),
    assistantExtension: fileURLToPath(new URL('../extension/assistant.mjs', import.meta.url))
  };
  const assistant = service.use(new Assistant(service, { delay: options.assistantDelay, push, assistantExtension: extensionPaths.assistantExtension }));
  const coordination = service.use(new Coordinators(service, { bridgeToken: config.bridgeToken, workerExtension: extensionPaths.workerExtension, sessionExtension: extensionPaths.sessionExtension }));
  const clientDeps = { pairing, coordination, assistant, piUpdate, voicePool, voiceOptions };
  let closing;
  const logStop = message => {
    const line = `${new Date().toISOString()} Pi Remote host ${process.pid}: ${message.replace(/[\r\n]+/g, ' ')}\n`;
    try { appendFileSync(join(dir, 'host.log'), line, { mode: 0o600 }); }
    catch (error) { console.error(line.trimEnd(), 'Could not write host.log:', error.message); }
  };
  const status = () => ({ protocol: 1, pid: process.pid, execPath: process.execPath, publicUrl, relayUrl,
    relayConnected: disconnectRelay?.connected() ?? false, relayOutdated: disconnectRelay?.outdated() ?? false, closing: !!closing,
    busyWorkers: service.busyWorkers + Number(!!piUpdate?.installing), managedSessions: service.managedSessions });
  const http = createServer((req, res) => {
    if (req.url === '/_pi/coordinator') { void coordination.handle(req, res); return; }
    if (req.url === '/_pi/assistant') { void assistant.handle(req, res); return; }
    if (!['/_pi/remote', '/_pi/pair', '/_pi/handoff'].includes(req.url)) { serveStatic(req, res, undefined, options.extraAssets); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Connection', 'close');
    if (req.headers.origin || !equalSecret(req.headers.authorization, 'Bearer ' + config.bridgeToken)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    if (req.url === '/_pi/pair') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(pairing.issue())); return;
    }
    if (req.url === '/_pi/handoff') {
      if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
      void service.handoff(req.headers['x-pi-remote-session']).then(value => {
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value));
      }, error => {
        const expected = error.code === 'EHANDOFF';
        if (!expected) logStop('handoff failed: ' + error.message);
        res.writeHead(expected ? 409 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: expected ? error.message : 'Could not release this session. Try again.' }));
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'DELETE') { res.writeHead(405); res.end(); return; }
    if (req.method === 'DELETE' && req.headers['x-pi-remote-idle-only'] === '1' && (service.busyWorkers || piUpdate?.installing)) {
      res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status())); return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(status()));
    if (req.method === 'DELETE') void close('DELETE /_pi/remote').catch(() => {}); // close logs shutdown failures.
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });
  const origins = new Set(['http://127.0.0.1:' + port, 'http://localhost:' + port]);
  origins.add(publicUrl);
  http.on('upgrade', (req, socket, head) => {
    const bridge = req.url === '/bridge', pair = req.url === '/pair';
    if (closing || (!bridge && !pair && req.url !== '/ws') || (!bridge && !originAllowed(req.headers.origin, [...origins])) || (bridge && req.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => {});
      if (pair) { pairing.attach(ws); return; }
      const timer = setTimeout(() => ws.close(1008, 'Authentication required'), 5000);
      ws.once('close', () => clearTimeout(timer));
      ws.once('message', raw => {
        clearTimeout(timer);
        try {
          const auth = parseObject(raw);
          if (auth.type !== 'auth' || !equalSecret(auth.token, bridge ? config.bridgeToken : config.clientToken)) throw new Error('Authentication failed');
          if (!bridge) {
            if (auth.e2e === true) acceptSealed(ws, e2eKey(config), sealed => attachClient(sealed, service, clientDeps));
            else attachClient(ws, service, { ...clientDeps, pairing: undefined });
            return;
          }
          protectSocket(ws);
          ws.on('message', raw => {
            try {
              const packet = parseObject(raw);
              if (packet.type === 'register') service.register(ws, packet.state, packet.owner);
              else if (packet.type === 'snapshot') service.snapshot(ws, packet.state);
              else if (packet.type === 'result') service.result(ws, packet);
              else throw new Error('Unsupported bridge message');
            } catch (e) { send(ws, { type: 'notice', error: e.message }); ws.close(1008, e.message.slice(0, 100)); }
          });
          ws.once('close', () => service.disconnected(ws));
          send(ws, { type: 'ready' });
        } catch { ws.close(1008, 'Authentication failed'); }
      });
    });
  });
  // Browsers can preconnect without sending headers; Node's graceful close waits for those sockets.
  const preconnections = new Set();
  http.on('connection', socket => {
    preconnections.add(socket);
    socket.once('data', () => preconnections.delete(socket));
    socket.once('close', () => preconnections.delete(socket));
  });
  let disconnectRelay;
  try {
    await new Promise((resolve, reject) => { http.once('error', reject); http.listen(port, '127.0.0.1', resolve); });
    const actualPort = http.address().port;
    const localOrigin = 'http://127.0.0.1:' + actualPort;
    coordination.setOrigin(localOrigin);
    assistant.setOrigin(localOrigin);
    const locks = join(dir, 'locks');
    const claim = () => acquireLock(locks, 'service', { kind: 'service', port: actualPort });
    try { lock = claim(); }
    catch (error) {
      if (error.code !== 'ELOCKED') throw error;
      let owner, recoveryPort;
      try {
        owner = JSON.parse(readFileSync(join(locks, 'service.json'), 'utf8'));
        recoveryPort = owner?.port ?? JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).port;
      } catch { throw error; }
      if (owner?.kind !== 'service' || processExists(owner.pid) || recoveryPort !== actualPort) throw error;
      // Binding the recorded port serializes recovery across processes. Never
      // unlink before listen, or a concurrent starter could lose its new lock.
      unlockDead(locks, 'service');
      lock = claim();
    }
    // Worker startup must not consume the background host's readiness timeout.
    void service.restore();
    assistant.schedule();
    origins.add('http://127.0.0.1:' + actualPort); origins.add('http://localhost:' + actualPort);
    if (relayUrl) disconnectRelay = connectRelay(service, relayUrl, config.relayToken, { key: e2eKey(config), ...clientDeps });
  } catch (e) {
    logStop('stopping: error: ' + e.message);
    await service.close(); lock?.release();
    await new Promise(resolve => http.close(resolve));
    logStop('stopped: error: ' + e.message);
    throw e;
  }
  function close(reason = 'API close') {
    return closing ??= (async () => {
      logStop('stopping: ' + reason);
      const started = Date.now(), elapsed = () => Date.now() - started + 'ms';
      try {
        disconnectRelay?.();
        for (const ws of wss.clients) ws.terminate();
        wss.close(); await service.close();
        const workers = elapsed();
        const disconnected = new Promise(resolve => http.close(resolve));
        for (const socket of preconnections) socket.destroy();
        await disconnected; lock.release();
        logStop(`stopped: ${reason} (workers ${workers}, connections ${elapsed()})`);
      } catch (error) {
        logStop('stop failed: ' + reason + ': ' + error.message);
        throw error;
      }
    })();
  }
  return { http, service, coordination, assistant, status, close };
}
