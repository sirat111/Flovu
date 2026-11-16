// Stellvertreter für fluvo in `pnpm check:proxy`: antwortet auf jede Anfrage mit dem, was beim Programm
// hinter dem Türsteher ankommt (Absender-Angabe, Rechnername, Socket), und setzt zwei Sicherheits-Header,
// die der Türsteher unverändert durchreichen muss. Läuft nur im Prüf-Container, nie im Betrieb.
import { createServer } from 'node:http';

const server = createServer((request, response) => {
  const body = JSON.stringify({
    forwardedFor: request.headers['x-forwarded-for'] ?? null,
    forwardedHost: request.headers['x-forwarded-host'] ?? null,
    forwardedProto: request.headers['x-forwarded-proto'] ?? null,
    host: request.headers.host ?? null,
    path: request.url ?? null,
    socket: request.socket.remoteAddress ?? null,
  });
  response.writeHead(200, {
    'content-type': 'application/json',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'",
  });
  response.end(body);
});

server.listen(3000, '0.0.0.0');
process.once('SIGTERM', () => server.close(() => process.exit(0)));
