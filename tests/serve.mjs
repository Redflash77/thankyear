// Tiny static file server for local use and the end-to-end tests. No dependencies.
// Usage: node tests/serve.mjs [port]   (serves the app folder; default port 8080)
// Unknown paths get 404.html with status 404, like GitHub Pages.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

async function resolveFile(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  p = normalize(p).replace(/^(\.\.[/\\])+/, '');
  let full = join(ROOT, p);
  if (!full.startsWith(ROOT + sep) && full !== ROOT) return null;
  try {
    const s = await stat(full);
    if (s.isDirectory()) {
      // Like GitHub Pages: /guides -> /guides/ so relative links inside resolve correctly.
      if (!p.endsWith('/')) return { redirect: true };
      full = join(full, 'index.html');
    }
    await stat(full);
    return { file: full };
  } catch {
    return null;
  }
}

/**
 * @param {number} port 0 picks a free port
 * @param {{base?: string}} options base: serve the site under a sub-path such as '/thankyear/'
 *   (like a GitHub Pages project site) to prove every URL is relative.
 */
export function startServer(port = 0, { base = '/' } = {}) {
  const prefix = base.endsWith('/') ? base : base + '/';
  const server = createServer(async (req, res) => {
    try {
      const reqPath = req.url || '/';
      const inBase = reqPath.startsWith(prefix) || reqPath + '/' === prefix;
      const found = inBase ? await resolveFile('/' + reqPath.slice(prefix.length)) : null;
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (found && found.redirect) {
        const [path, query] = reqPath.split('?');
        res.writeHead(301, { ...headers, Location: path + '/' + (query ? '?' + query : '') });
        res.end();
        return;
      }
      const file = found && found.file;
      if (!file) {
        const body = await readFile(join(ROOT, '404.html'));
        res.writeHead(404, { ...headers, 'Content-Type': TYPES['.html'] });
        res.end(body);
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(body);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Server error: ' + err.message);
    }
  });
  return new Promise((resolveStart) => {
    server.listen(port, '127.0.0.1', () => {
      const { port: actual } = server.address();
      resolveStart({ server, port: actual, url: `http://127.0.0.1:${actual}${prefix}` });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8080);
  startServer(port).then(({ url }) => console.log(`Thankyear running at ${url}  (Ctrl+C to stop)`));
}
