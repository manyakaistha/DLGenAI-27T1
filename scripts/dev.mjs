import http from 'node:http';
import YAML from 'yaml';
import fs from 'node:fs/promises';
import path from 'node:path';
import { contentFile, readContent, updateContent } from './content-store.mjs';

const root = await fs.realpath(path.resolve(process.env.WORKSPACE_ROOT || process.cwd()));
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const within = (base, target) => target === base || target.startsWith(`${base}${path.sep}`);

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
  res.end(body);
}

function localRequest(req) {
  const remote = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  if (!['127.0.0.1', '::1'].includes(remote)) return false;
  const hostHeader = req.headers.host;
  if (!hostHeader) return false;
  let parsedHost;
  try { parsedHost = new URL(`http://${hostHeader}`).hostname; } catch { return false; }
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsedHost)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.host !== hostHeader) return false;
    } catch { return false; }
  }
  return true;
}

async function staticFile(pathname, req, res) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { send(res, 400, 'Bad path.'); return; }
  if (decoded.includes('\0') || decoded.includes('\\')) { send(res, 400, 'Bad path.'); return; }
  let relative;
  if (decoded === '/' || decoded === '/index.html') relative = 'index.html';
  else if (decoded.startsWith('/content/')) relative = path.join('public', decoded.slice(1));
  else relative = decoded.slice(1);
  const candidate = path.resolve(root, relative);
  if (!within(root, candidate)) { send(res, 403, 'Forbidden.'); return; }
  let actual;
  try { actual = await fs.realpath(candidate); } catch {
    // Hash-routed client pages may use extensionless paths.
    if (!path.extname(decoded) && (decoded === '/' || decoded === '/index.html' || decoded.startsWith('/'))) {
      try { actual = await fs.realpath(path.join(root, 'index.html')); } catch { send(res, 404, 'Not found.'); return; }
    } else { send(res, 404, 'Not found.'); return; }
  }
  if (!within(root, actual)) { send(res, 403, 'Forbidden.'); return; }
  let stat;
  try { stat = await fs.stat(actual); } catch { send(res, 404, 'Not found.'); return; }
  if (!stat.isFile()) { send(res, 404, 'Not found.'); return; }
  const type = mimeTypes[path.extname(actual).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'x-content-type-options': 'nosniff' });
  if (req.method === 'HEAD') res.end();
  else res.end(await fs.readFile(actual));
}

const server = http.createServer(async (req, res) => {
  if (!localRequest(req)) { send(res, 403, 'Local requests only.'); return; }
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/library' || url.pathname.startsWith('/content/library.') || url.pathname.startsWith('/research/') || url.pathname.startsWith('/archive/') || /^\/demos\/(drift|garden|orbit|rift|signal|showcase)\.html$/.test(url.pathname)) { send(res, 404, 'Not found.'); return; }
  if (url.pathname === '/api/content') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'Method not allowed.'); return; }
    try { send(res, 200, JSON.stringify((await readContent(contentFile(root))).content), 'application/json; charset=utf-8'); }
    catch (error) { send(res, 500, error.message); }
    return;
  }
  if (url.pathname === '/api/update') {
    if (req.method !== 'POST') { send(res, 405, 'Method not allowed.'); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on('end', async () => {
      try {
        const input = JSON.parse(body);
        const content = await updateContent(input, { file: contentFile(root) });
        send(res, 200, JSON.stringify({ ok: true, content }), 'application/json; charset=utf-8');
      } catch (error) {
        const status = error instanceof SyntaxError ? 400 : /ENOENT/.test(error.code || '') ? 404 : 400;
        send(res, status, JSON.stringify({ error: error.message }), 'application/json; charset=utf-8');
      }
    });
    return;
  }
  if (url.pathname === '/content/site.yaml') {
    if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'Method not allowed.'); return; }
    try { send(res, 200, (await fs.readFile(contentFile(root), 'utf8')), 'text/yaml; charset=utf-8'); }
    catch { send(res, 404, 'Not found.'); }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'Method not allowed.'); return; }
  await staticFile(url.pathname, req, res);
});

server.listen(port, host, () => {
  const address = server.address();
  console.log(`Local development server: http://${host}:${address.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
