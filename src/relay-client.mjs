import { WebSocket } from 'ws';
import { EventEmitter } from 'node:events';
import { parseObject, send, protectSocket } from './config.mjs';
import { readAsset } from './http.mjs';
import { attachClient } from './client-channel.mjs';
import { acceptSealed } from './e2e.mjs';
import { MAX_WS_PAYLOAD, RELAY_PROTOCOL } from './shared.mjs';

class VirtualSocket extends EventEmitter {
  constructor(host, id) { super(); this.host = host; this.id = id; this.readyState = 1; }
  get bufferedAmount() { return this.host.bufferedAmount; }
  send(data) { send(this.host, { type: 'data', id: this.id, data }); }
  ping() { this.emit('pong'); }
  terminate() { this.close(); }
  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3; send(this.host, { type: 'close', id: this.id }); this.emit('close');
  }
}

export function connectRelay(service, url, token, { key, pairing, coordination, assistant, piUpdate, voicePool, voiceOptions, allowInsecure = false } = {}) {
  if (!key) throw new Error('Relay channels require an encryption key');
  const target = new URL(url);
  if (target.protocol !== 'wss:' && !(allowInsecure && target.protocol === 'ws:' && ['127.0.0.1', 'localhost'].includes(target.hostname))) throw new Error('Relay URL must use wss:// (loopback ws:// only in tests)');
  target.pathname = '/host'; target.search = ''; target.hash = '';
  let stopped = false, connected = false, outdated = false, socket, timer;
  const connect = () => {
    if (stopped) return;
    const ws = new WebSocket(target, { maxPayload: MAX_WS_PAYLOAD }); socket = ws;
    const virtual = new Map();
    const readyTimer = setTimeout(() => ws.terminate(), 20000);
    protectSocket(ws);
    ws.on('open', () => send(ws, { type: 'auth', token, version: RELAY_PROTOCOL }));
    ws.on('message', raw => {
      if (stopped || socket !== ws) return;
      try {
        const packet = parseObject(raw);
        if (packet.type === 'ready') { clearTimeout(readyTimer); connected = true; outdated = !(packet.version >= RELAY_PROTOCOL); }
        else if (packet.type === 'asset' && typeof packet.id === 'string') {
          let body;
          try { body = readAsset(packet.path).toString('base64'); } catch {}
          send(ws, { type: 'asset', id: packet.id, body });
        }
        else if (packet.type === 'open' && typeof packet.id === 'string') {
          if (virtual.has(packet.id) || virtual.size >= 16) throw new Error('Too many channels');
          const client = new VirtualSocket(ws, packet.id); virtual.set(packet.id, client);
          client.once('close', () => virtual.delete(packet.id));
          if (packet.pairing === true) {
            if (pairing) pairing.attach(client); else client.close();
          } else acceptSealed(client, key, sealed => attachClient(sealed, service, { pairing, coordination, assistant, piUpdate, voicePool, voiceOptions }));
        } else if (packet.type === 'data' && typeof packet.data === 'string') virtual.get(packet.id)?.emit('message', packet.data);
        else if (packet.type === 'close') virtual.get(packet.id)?.close();
      } catch { ws.close(1008, 'Invalid relay message'); }
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(readyTimer);
      connected = false;
      for (const client of virtual.values()) client.close();
      if (!stopped) timer = setTimeout(connect, 2000);
    });
  };
  connect();
  const disconnect = () => {
    stopped = true; connected = false; clearTimeout(timer);
    const ws = socket;
    if (ws?.readyState === 1) { ws.close(1001, 'Computer stopping'); setTimeout(() => ws.terminate(), 1000).unref(); }
    else ws?.terminate();
  };
  disconnect.connected = () => connected;
  disconnect.outdated = () => connected && outdated;
  return disconnect;
}
