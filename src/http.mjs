import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const files = new Map([
  ['/voice.js', ['voice.js', 'text/javascript; charset=utf-8']],
  ['/voice-buffer.js', ['voice-buffer.js', 'text/javascript; charset=utf-8']],
  ['/voice.css', ['voice.css', 'text/css; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/protocol.js', ['protocol.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/markdown.js', ['markdown.js', 'text/javascript; charset=utf-8']],
  ['/avatars.js', ['avatars.js', 'text/javascript; charset=utf-8']],
  ['/push.js', ['push.js', 'text/javascript; charset=utf-8']],
  ['/activity-debug.js', ['activity-debug.js', 'text/javascript; charset=utf-8']],
  ['/image-viewer.js', ['image-viewer.js', 'text/javascript; charset=utf-8']],
  ['/diagrams.js', ['diagrams.js', 'text/javascript; charset=utf-8']],
  ['/diagram-renderer.html', ['diagram-renderer.html', 'text/html; charset=utf-8']],
  ['/diagram-renderer.js', ['diagram-renderer.js', 'text/javascript; charset=utf-8']],
  ['/mermaid-tiny.js', ['../node_modules/@mermaid-js/tiny/dist/mermaid.tiny.js', 'text/javascript; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
  ['/images.js', ['images.js', 'text/javascript; charset=utf-8']],
  ['/videos.js', ['videos.js', 'text/javascript; charset=utf-8']],
  ['/e2e.js', ['e2e.js', 'text/javascript; charset=utf-8']],
  ['/pairing.js', ['pairing.js', 'text/javascript; charset=utf-8']],
  ['/qr.js', ['qr.js', 'text/javascript; charset=utf-8']],
  ['/jsqr.js', ['../node_modules/jsqr/dist/jsQR.js', 'text/javascript; charset=utf-8']],
  ['/markdown-it.mjs', ['../node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/sw.js', ['sw.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
  ['/apple-touch-icon.png', ['apple-touch-icon.png', 'image/png']]
]);

const lookup = (path, extraFiles) => files.get(path) || extraFiles?.get(path);

export const assetPath = (req, extraFiles) => {
  const path = (req.url || '/').split('?')[0];
  return req.method === 'GET' && lookup(path, extraFiles) ? path : undefined;
};

export const readAsset = (path, extraFiles) => readFileSync(new URL('../web/' + lookup(path, extraFiles)[0], import.meta.url));

export function serveStatic(req, res, body, extraFiles) {
  const path = (req.url || '/').split('?')[0];
  const nonce = path === '/diagram-renderer.html' ? randomBytes(18).toString('base64') : undefined;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Security-Policy', path === '/diagram-renderer.html'
    ? `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; sandbox allow-scripts`
    : "default-src 'none'; script-src 'self'; style-src 'self'; " + (path === '/sdk-guide.html' ? "font-src 'self'; " : "") + "connect-src 'self'; img-src 'self' blob:; media-src blob:; frame-src 'self'; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (path === '/health' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  const entry = assetPath(req, extraFiles) && lookup(path, extraFiles);
  if (!entry) { res.writeHead(404); res.end('Not found'); return; }
  body ??= readAsset(path, extraFiles);
  if (nonce) body = Buffer.from(body.toString().replaceAll('nonce="diagram-script"', `nonce="${nonce}"`));
  const etag = 'W/"' + createHash('sha256').update(body).digest('base64url').slice(0, 22) + '"';
  res.setHeader('ETag', etag); res.setHeader('Vary', 'Accept-Encoding');
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return; }
  const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, { 'Content-Type': entry[1], ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(gzip ? gzipSync(body) : body);
}
