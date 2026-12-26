// Läuft in einem Absender-Container von `pnpm check:proxy` und schickt Anfragen an den Türsteher. Der
// Auftrag kommt als JSON im ersten Argument, das Ergebnis geht als eine JSON-Zeile auf stdout.
//
//   { kind: 'burst', url, count, headers?, servername? }
//                                                 viele Anfragen schnell hintereinander → Zahl je Status
//   { kind: 'request', url, headers?, servername? } eine Anfrage mit eigener Host-Kopfzeile → Status,
//                                                  Kopfzeilen, Inhalt
//   { kind: 'raw', host, port, tls, payload }     kaputte Anfrage direkt auf den Socket → erste Antwortzeile
//
// Das Zertifikat wird nicht geprüft: lokal hat der Türsteher nur sein selbst erzeugtes Standard-Zertifikat.
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';

const BATCH = 25;
const TIMEOUT_MS = 10_000;

function once({ url, headers = {}, servername }) {
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      target,
      {
        method: 'GET',
        headers,
        rejectUnauthorized: false,
        ...(servername === undefined ? {} : { servername }),
        timeout: TIMEOUT_MS,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function burst({ url, count, headers, servername }) {
  const statuses = {};
  for (let sent = 0; sent < count; sent += BATCH) {
    const size = Math.min(BATCH, count - sent);
    const results = await Promise.all(
      Array.from({ length: size }, () => once({ url, headers, servername })),
    );
    for (const { status } of results) statuses[status] = (statuses[status] ?? 0) + 1;
  }
  return { statuses };
}

function raw({ host, port, tls, payload }) {
  return new Promise((resolve) => {
    const socket = tls
      ? tlsConnect({ host, port, rejectUnauthorized: false, servername: 'broken.invalid' })
      : netConnect({ host, port });
    let answer = '';
    const done = () => resolve({ firstLine: answer.split('\r\n', 1)[0] ?? '' });
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy());
    socket.on(tls ? 'secureConnect' : 'connect', () => socket.write(payload));
    socket.on('data', (chunk) => {
      answer += chunk.toString('utf8');
    });
    socket.on('error', done);
    socket.on('close', done);
  });
}

const task = JSON.parse(process.argv[2] ?? '{}');
const handlers = { burst, request: once, raw };
const handler = handlers[task.kind];
if (handler === undefined) {
  process.stderr.write('unbekannter Auftrag\n');
  process.exit(2);
}
try {
  process.stdout.write(`${JSON.stringify(await handler(task))}\n`);
} catch (error) {
  process.stdout.write(
    `${JSON.stringify({ error: error?.code ?? error?.message ?? 'unbekannt' })}\n`,
  );
}
