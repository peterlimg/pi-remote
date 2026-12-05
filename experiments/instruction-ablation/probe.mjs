import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const load = file => import(pathToFileURL(resolve(file)));
const { serveStatic } = await load('src/http.mjs');
const { prototypeAssets } = await load('test/prototype-assets.mjs');
const requests = {};
for (const [mode, routes] of [['preview', prototypeAssets], ['production', undefined]]) {
  const server = createServer((req, res) => serveStatic(req, res, undefined, routes));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (const [path, method = 'GET'] of [['/icons.html'], ['/icons.html?view=phone'], ['/session-icons-prototype.html'], ['/session-icons-prototype.css'], ['/session-icons-prototype.js'], ['/icons.html', 'POST'], ['/unknown.html']]) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {method, redirect:'manual'});
      requests[`${mode} ${method} ${path}`] = {status: response.status, type: response.headers.get('content-type'), sha256: createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')};
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
}
console.log(JSON.stringify(requests));
