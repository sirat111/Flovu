// Statischer Mini-Server für den Oberflächen-Prototyp (node:http, keine Abhängigkeit). Nur lokal.
// Wurzel ist docs/konzept/oberflaechen/, damit der Prototyp design-system/tokens.css und bausteine.css direkt lädt.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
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
    /[/\\]$/.test(path) || path === '' || path === '.' ? join(path, 'index.html') : path,
  );
  if (!file.startsWith(root)) return res.writeHead(403).end();
  // Startadresse führt zur Übersicht aller Prototyp-Seiten.
  if (path === '' || path === '.') return res.writeHead(302, { location: '/prototyp/' }).end();
  try {
    const body = await readFile(file);
    res
      .writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' })
      .end(body);
  } catch {
    res.writeHead(404).end('nicht gefunden');
  }
}).listen(port, '127.0.0.1', () =>
  process.stdout.write(`Prototyp auf http://127.0.0.1:${port}\n`),
);
