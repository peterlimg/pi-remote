import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rm } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { dataDir } from '../src/config.mjs';
import { isVideo, MAX_VIDEO_BYTES, videoMessage, splitVideoMessage } from '../web/videos.js';

const inputs = process.argv.slice(2), dirs = [], paths = [];
try {
  assert(inputs.length >= 1 && inputs.length <= 4, 'Usage: node scripts/attach-videos.mjs VIDEO [VIDEO ...] (up to four)');
  const root = resolve(dataDir(), 'videos');
  await mkdir(root, {recursive: true, mode: 0o700});
  assert((await lstat(root)).isDirectory(), 'Refusing a linked video directory');
  for (const input of inputs) {
    const name = basename(input);
    assert(isVideo({name}) && /^[a-zA-Z0-9._-]{1,180}$/.test(name), 'Expected a plain video filename');
    const source = await open(input, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await source.stat();
      assert(stat.isFile() && stat.size > 0 && stat.size <= MAX_VIDEO_BYTES, 'Invalid video size or file type');
      const dir = resolve(root, randomUUID());
      await mkdir(dir, {mode: 0o700}); dirs.push(dir);
      const path = resolve(dir, name), dest = await open(path, 'wx', 0o600);
      try { await pipeline(source.createReadStream({end: stat.size - 1}), dest.createWriteStream()); }
      finally { await dest.close(); }
      assert.equal((await lstat(path)).size, stat.size, 'Incomplete video');
      paths.push(path);
    } finally { await source.close(); }
  }
  const block = videoMessage('', paths, 'assistant');
  assert.deepEqual(splitVideoMessage(block, 'assistant').paths, paths);
  console.log(block);
} catch (error) {
  for (const dir of dirs) await rm(dir, {recursive: true, force: true});
  console.error(error.message); process.exitCode = 1;
}
