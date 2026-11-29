import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { equalSecret, parseObject, send, protectSocket, originAllowed } from './config.mjs';
import { serveStatic, assetPath } from './http.mjs';
import { MAX_WS_PAYLOAD, RELAY_PROTOCOL } from './shared.mjs';

export { RELAY_PROTOCOL };

export async function startRelay({ hostToken, clientToken, publicUrl, port = 8788, bind = '127.0.0.1' }) {
  if (!hostToken || hostToken.length < 32 || !clientToken || clientToken.length < 32 || hostToken === clientToken) throw new Error('Relay requires two distinct secrets of at least 32 characters');
  if (!publicUrl) throw new Error('PI_REMOTE_PUBLIC_URL is required');
  const origin = new URL(publicUrl).origin;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });
  let host;
  const clients = new Map(), arrivals = new EventEmitter().setMaxListeners(0);
  const hostAsset = async path => {
    if (!host) await once(arrivals, 'host', { signal: AbortSignal.timeout(5000) }).catch(() => {});
    const current = host;
    if (!current?.assets) return;
    if (!current.assets.has(path)) {
      const asset = new Promise(resolve => {
        const id = randomUUID();
        const done = body => { clearTimeout(timer); current.pending.delete(id); resolve(typeof body === 'string' ? Buffer.from(body, 'base64') : undefined); };
        const timer = setTimeout(done, 10000);
        current.pending.set(id, done);
        send(current, { type: 'asset', id, path });
      });
      current.assets.set(path, asset);
      asset.then(body => { if (!body) current.assets.delete(path); });
    }
    return current.assets.get(path);
  };
  const openClient = (ws, pairing = false) => {
    if (!host || host.readyState !== 1) { send(ws, { type: 'notice', error: 'Computer is offline' }); ws.close(1013, 'Computer offline'); return; }
    if (clients.size >= 16) { ws.close(1013, 'Too many clients'); return; }
    const id = randomUUID(); clients.set(id, ws); send(host, { type: 'open', id, ...(pairing ? { pairing: true } : {}) });
    ws.on('message', raw => send(host || {}, { type: 'data', id, data: raw.toString() }));
    ws.once('close', () => { clients.delete(id); if (host) send(host, { type: 'close', id }); });
  };
  const http = createServer(async (req, res) => {
    const path = assetPath(req);
    serveStatic(req, res, path && await hostAsset(path));
  });
  http.on('upgrade', (req, socket, head) => {
    if (!['/host', '/ws', '/pair'].includes(req.url || '') || (req.url !== '/host' && !originAllowed(req.headers.origin, [origin]))) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      const isHost = req.url === '/host';
      if (req.url === '/pair') {
        protectSocket(ws); ws.on('error', () => {});
        if (host && !host.pairing) { send(ws, { type: 'pair-error', error: 'Update Pi Remote on your computer to pair with a code.' }); ws.close(1000); return; }
        const deadline = setTimeout(() => ws.close(1000), 15000);
        ws.once('close', () => clearTimeout(deadline));
        openClient(ws, true); return;
      }
      const timer = setTimeout(() => ws.close(1008, 'Authentication required'), 5000);
      protectSocket(ws);
      ws.once('message', raw => {
        clearTimeout(timer);
        let auth;
        try { auth = parseObject(raw); } catch { ws.close(1008, 'Invalid authentication'); return; }
        if (auth.type !== 'auth' || !equalSecret(auth.token, isHost ? hostToken : clientToken)) {
          ws.close(1008, 'Authentication failed'); return;
        }
        if (isHost) {
          if (host) {
            const stale = host; host = undefined;
            for (const client of clients.values()) client.close(1012, 'Computer reconnected');
            clients.clear(); stale.terminate();
          }
          host = ws; ws.pairing = auth.version >= 3; send(ws, { type: 'ready', version: RELAY_PROTOCOL });
          if (auth.version >= 2) { ws.assets = new Map(); ws.pending = new Map(); }
          arrivals.emit('host');
          ws.on('message', raw => {
            try {
              const packet = parseObject(raw);
              if (packet.type === 'asset' && typeof packet.id === 'string') ws.pending?.get(packet.id)?.(packet.body);
              else if (packet.type === 'data' && typeof packet.data === 'string') {
                const client = clients.get(packet.id);
                if (client?.readyState === 1) {
                  if (client.bufferedAmount > 8 * 1024 * 1024) client.close(1013, 'Slow connection');
                  else client.send(packet.data);
                }
              } else if (packet.type === 'close') clients.get(packet.id)?.close(1012, 'Computer closed channel');
            } catch { ws.close(1008, 'Invalid relay packet'); }
          });
          ws.once('close', () => {
            for (const done of ws.pending?.values() || []) done();
            if (host !== ws) return;
            host = undefined; for (const client of clients.values()) client.close(1012, 'Computer disconnected'); clients.clear();
          });
        } else {
          openClient(ws);
        }
      });
      ws.once('close', () => clearTimeout(timer));
      ws.on('error', () => {});
    });
  });
  await new Promise((resolve, reject) => { http.once('error', reject); http.listen(port, bind, resolve); });
  return { http, async close() { for (const ws of wss.clients) ws.terminate(); wss.close(); await new Promise(resolve => http.close(resolve)); } };
}
