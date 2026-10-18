// Statischer Mini-Server für die Design-System-Übersicht (node:http, keine Abhängigkeit). Nur lokal.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const port = Number(process.env.PORT) || 4794;

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(
    /^[/\\]+/,
    '',
  );
  const file = join(
    root,
    path.endsWith('/') || path === '' || path === '.' ? join(path, 'index.html') : path,
  );
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res
      .writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' })
      .end(body);
  } catch {
    res.writeHead(404).end('nicht gefunden');
  }
}).listen(port, '127.0.0.1', () =>
  process.stdout.write(`Design-System auf http://127.0.0.1:${port}\n`),
);
