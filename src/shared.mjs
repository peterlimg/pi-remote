import { writeFileSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, isAbsolute, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

export const ASTRA_PERSISTENT = 'astra-persistent';
export const EXTENSION_INPUT = 'pi-remote-extension-input';
export const TASK_EVENT_PREFIX = '[Pi Remote task events]\n';
export const ASSISTANT_EVENT_PREFIX = '[Pi Remote session events]\n';
export const CLAUDE_SDK_CHECKPOINT = 'claude-sdk-checkpoint';
// A 10 MiB image is base64-encoded twice on encrypted connections, plus JSON and prompt text.
export const MAX_WS_PAYLOAD = 20 * 1024 * 1024;
export const RELAY_PROTOCOL = 4;

export function canonical(file) {
  const absolute = resolve(file);
  try { return realpathSync(absolute); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const parent = dirname(absolute);
    if (parent === absolute) throw e;
    return join(canonical(parent), basename(absolute));
  }
}

export function isSessionId(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function isInsideDir(file, dir, { allowEqual = false } = {}) {
  const rel = relative(canonical(dir), canonical(file));
  if (!rel) return allowEqual;
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

export function writeFileAtomic(file, data, mode = 0o600) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, data, { flag: 'wx', mode });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function publicError(message, status = 400) {
  return Object.assign(new Error(message), { public: true, status });
}

export function sessionDirSlug(cwd) {
  return '--' + cwd.replace(/^[\\/]/, '').replace(/[\\/:]/g, '-') + '--';
}

export function piAgentDir(env = {}) {
  return env.PI_CODING_AGENT_DIR || process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
}
