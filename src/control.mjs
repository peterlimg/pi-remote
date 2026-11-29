import { spawn } from 'node:child_process';
import { openSync, closeSync, fchmodSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { dataDir, loadConfig } from './config.mjs';
import { processExists } from './locks.mjs';

// A host left by an older install, or one whose config was replaced, holds the port with a token
// this install lacks. Hosts since 2026-10-03 exit on their own; older ones never do. The service
// lock in this data directory still names it, so stop it by pid.
async function stopUncontrollable(config, dir) {
  let owner;
  try { owner = JSON.parse(readFileSync(join(dir, 'locks', 'service.json'), 'utf8')); } catch { return false; }
  if (owner?.kind !== 'service' || owner.port !== config.port || !processExists(owner.pid) || owner.pid === process.pid) return false;
  // Hosts whose earlier shutdown failed ignore SIGTERM, so force them after a graceful chance.
  for (const [signal, wait] of [['SIGTERM', 10000], ['SIGKILL', 2000]]) {
    try { process.kill(owner.pid, signal); } catch { return !processExists(owner.pid); }
    for (const end = Date.now() + wait; Date.now() < end; await delay(100)) if (!processExists(owner.pid)) return true;
  }
  return false;
}

export async function hostStatus(config = loadConfig(), method = 'GET', dir = dataDir(), { idleOnly = false } = {}) {
  let response;
  try {
    response = await fetch('http://127.0.0.1:' + config.port + '/_pi/remote', {
      method, headers: { Authorization: 'Bearer ' + config.bridgeToken, ...(idleOnly ? { 'X-Pi-Remote-Idle-Only': '1' } : {}) },
      signal: AbortSignal.timeout(10000), redirect: 'error'
    });
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    if (error.name === 'TimeoutError') throw Object.assign(new Error('Pi Remote control request timed out.', { cause: error }), { code: 'EHOSTTIMEOUT' });
    throw new Error('Cannot reach Pi Remote: ' + error.message, { cause: error });
  }
  if (!response.ok) {
    if (response.status === 409 && idleOnly) throw Object.assign(new Error('Pi sessions are still working or saving checkpoints.'), { code: 'ERESTARTBUSY' });
    if (response.status === 403 && idleOnly) throw Object.assign(new Error('Cannot authenticate a safe Pi Remote restart.'), { code: 'EHOSTAUTH' });
    if (response.status === 403 && !idleOnly && await stopUncontrollable(config, dir)) return null;
    throw new Error('Cannot control the service on port ' + config.port + '. Stop it once with: kill $(lsof -tiTCP:' + config.port + ' -sTCP:LISTEN), then run /pi-remote again.');
  }
  const status = await response.json();
  if (status.protocol !== 1) throw new Error('Unsupported Pi Remote service');
  return status;
}

export async function ensureHost(config = loadConfig(), dir = dataDir(), { idleOnly = false, execPath = process.execPath } = {}) {
  dir = resolve(dir);
  const running = await hostStatus(config, 'GET', dir, { idleOnly });
  if (running) {
    if (running.closing) throw new Error('Pi Remote is stopping. Try again shortly.');
    return running;
  }
  const logPath = join(dir, 'host.log');
  const log = openSync(logPath, 'a', 0o600);
  fchmodSync(log, 0o600);
  let child;
  try {
    child = spawn(execPath, [fileURLToPath(new URL('../bin/pi-remote.mjs', import.meta.url)), 'serve'], {
      detached: true, cwd: dir, stdio: ['ignore', log, log, 'ipc'],
      env: { ...process.env, PATH: [dirname(execPath), process.env.PATH].filter(Boolean).join(delimiter),
        PI_REMOTE_HOME: dir, PI_REMOTE_PORT: String(config.port),
        PI_REMOTE_PUBLIC_URL: config.publicUrl, PI_REMOTE_RELAY_URL: config.relayUrl }
    });
  } finally { closeSync(log); }
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('Pi Remote startup timed out. See ' + logPath)); }, 10000);
      const finish = (error, value) => { clearTimeout(timer); error ? reject(error) : resolve(value); };
      child.once('error', error => finish(error));
      child.once('exit', () => finish(new Error('Pi Remote could not start. See ' + logPath + '; stale service lock recovery: pi-remote unlock service')));
      child.on('message', message => {
        if (message.type === 'ready') finish(null, message.status);
        else if (message.type === 'error') finish(Object.assign(new Error(message.error), { code: message.code }));
      });
    });
  } catch (error) {
    // A concurrent start may have won the existing exclusive service lock.
    for (let attempt = 0; attempt < 100; attempt++) {
      const running = await hostStatus(config, 'GET', dir, { idleOnly });
      if (running && !running.closing) return running;
      if (error.code !== 'ELOCKED') break;
      let owner;
      try { owner = JSON.parse(readFileSync(join(dir, 'locks', 'service.json'), 'utf8')); } catch { break; }
      if (!processExists(owner.pid)) break;
      await delay(100);
    }
    if (error.code === 'ELOCKED') throw new Error('Pi Remote service is owned or has a stale lock. If its owner has exited, run pi-remote unlock service.');
    throw error;
  } finally {
    if (child.connected) child.disconnect();
    child.unref();
  }
}

export async function handoffSession(id, config = loadConfig()) {
  let response;
  try {
    response = await fetch('http://127.0.0.1:' + config.port + '/_pi/handoff', {
      method: 'POST', headers: { Authorization: 'Bearer ' + config.bridgeToken, 'X-Pi-Remote-Session': id },
      signal: AbortSignal.timeout(10000), redirect: 'error'
    });
  } catch (error) {
    throw new Error('Cannot reach Pi Remote to release this session. Check /pi-remote status, then /reload.', { cause: error });
  }
  if (response.status === 404 || response.status === 405) throw new Error('Update and restart Pi Remote on this computer before resuming a phone session here.');
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    const error = new Error(result.error || 'Pi Remote could not release this session. Check /pi-remote status, then /reload.');
    if (response.status === 409) error.code = 'EHANDOFF';
    throw error;
  }
}

function shutdownDisconnect(error) {
  for (let cause = error; cause; cause = cause.cause) {
    if (cause.code === 'ECONNRESET' || cause.code === 'ECONNREFUSED') return true;
  }
  return false;
}

export async function stopHost(config = loadConfig(), { idleOnly = false } = {}) {
  const deadline = Date.now() + 30000;
  let stopping;
  try {
    stopping = await hostStatus(config, 'DELETE', dataDir(), { idleOnly });
    if (!stopping) return false;
  } catch (error) {
    // DELETE may have been accepted before the connection was reset.
    if (!shutdownDisconnect(error)) throw error;
  }
  while (Date.now() < deadline) {
    if (stopping && !processExists(stopping.pid)) return true;
    await delay(100);
    try { if (!await hostStatus(config, 'GET', dataDir(), { idleOnly })) return true; }
    catch (error) {
      // An accepted DELETE can outlive individual status requests while workers close.
      if ((error.cause ?? error).name !== 'TimeoutError' && !shutdownDisconnect(error)) throw error;
    }
  }
  if (stopping && !processExists(stopping.pid)) return true;
  throw new Error('Pi Remote is still stopping after 30 seconds. Check /pi-remote status.');
}

export function queueHostRestart(dir = dataDir()) {
  const script = fileURLToPath(new URL('../scripts/restart-and-resume.mjs', import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, '--run'], { detached: true, stdio: 'ignore', env: { ...process.env, PI_REMOTE_HOME: dir } });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Restart did not finish')));
    child.unref();
  });
}

export async function restartHost(config = loadConfig(), dir = dataDir(), { idleOnly = false, execPath = process.execPath } = {}) {
  let stopError;
  try { await stopHost(config, { idleOnly }); }
  catch (error) { if (['ERESTARTBUSY', 'EHOSTAUTH'].includes(error.code) || idleOnly && error.code === 'EHOSTTIMEOUT') throw error; stopError = error; }
  // Even an unsuccessful stop wait may have delivered DELETE. Never skip startup.
  const deadline = Date.now() + 30000;
  for (;;) {
    try { return await ensureHost(config, dir, { idleOnly, execPath }); }
    catch (error) {
      if (error.code === 'EHOSTAUTH') throw error;
      if (Date.now() >= deadline) throw new AggregateError(stopError ? [stopError, error] : [error],
        'Pi Remote restart failed. Check ' + join(dir, 'host.log') + ': ' + error.message, { cause: error });
      await delay(250);
    }
  }
}
