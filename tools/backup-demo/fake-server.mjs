// HTTPS-Server der Attrappe; läuft in einem Wegwerf-Container der Vorführung. Zertifikat und
// Schlüssel erzeugt der Container beim Start selbst (nur für diesen Lauf).
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { respond } from './fake-services.mjs';

const state = { rejectUploads: process.env.FAKE_REJECT_UPLOADS === '1' };

const server = createServer(
  { cert: readFileSync('/certs/cert.pem'), key: readFileSync('/certs/key.pem') },
  (req, res) => {
    let bodyBytes = 0;
    req.on('data', (chunk) => {
      bodyBytes += chunk.length;
    });
    req.on('end', () => {
      const answer = respond(state, { method: req.method, url: req.url ?? '/', bodyBytes });
      if (answer.note !== undefined) process.stdout.write(`${answer.note}\n`);
      res.writeHead(answer.status, answer.headers);
      res.end(answer.body);
    });
  },
);
server.listen(8443, () => process.stdout.write('Attrappe bereit\n'));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
