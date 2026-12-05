import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path/posix';
import ts from 'typescript';
import { assetPath } from '../src/http.mjs';
import { prototypeAssets } from '../test/prototype-assets.mjs';

const layers = [
  ['web/protocol.js', 'src/shared.mjs'],
  ['src/catalog.mjs', 'src/history-worker.mjs'],
  ['src/rpc.mjs', 'src/live-session.mjs'],
  ['src/service.mjs'],
  ['src/assistant.mjs', 'src/coordinator.mjs', 'src/coordinator-store.mjs', 'src/task-recovery.mjs', 'src/task-workspaces.mjs', 'src/task-provider.mjs'],
  ['src/client-channel.mjs'],
  ['src/host.mjs']
];
const dependencies = new Map();
function visit(file, check, seen = new Set(), chain = []) {
  if (seen.has(file)) return;
  seen.add(file);
  if (!dependencies.has(file)) {
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    dependencies.set(file, importedFiles.filter(({fileName}) => fileName.startsWith('.')).map(({fileName}) => join(dirname(file), fileName)));
  }
  for (const dep of dependencies.get(file)) {
    const path = [...chain, file];
    assert.ok(check(dep), [...path, dep].join(' -> '));
    visit(dep, check, seen, path);
  }
}
const checked = new Set();
for (const name of readdirSync('src').filter(name => name.endsWith('.mjs'))) {
  visit(`src/${name}`, dep => !dep.startsWith('test/'), checked);
}
for (const [i, files] of layers.entries()) {
  const forbidden = new Set(layers.slice(i + 1).flat());
  for (const file of files) visit(file, dep => !forbidden.has(dep));
}
for (const file of ['src/history-worker.mjs', 'src/rpc.mjs', 'web/protocol.js']) {
  assert.doesNotMatch(readFileSync(file, 'utf8'), /\bPI_REMOTE_(?:ASSISTANT|COORDINATOR)(?:\b|_)/, file);
}
for (const file of ['src/coordinator.mjs', 'src/assistant.mjs']) {
  assert.ok(!readFileSync(file, 'utf8').includes('../extension/'), `${file}: inject extension paths in host.mjs`);
}
visit('src/relay-server.mjs', dep => ['src/config.mjs', 'src/http.mjs', 'src/shared.mjs'].includes(dep));
for (const url of prototypeAssets.keys()) {
  assert.equal(assetPath({method: 'GET', url}), undefined, `Shipped preview route: ${url}`);
}
