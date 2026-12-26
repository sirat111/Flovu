// Disposable CloudPRNT test server for a Star TSP143IV on the local network.
// Not part of the product: no database, no tenants, invented data only.
//
// Protocol: Star CloudPRNT Protocol Guide 2.5.2 (POST poll, GET job, DELETE confirm).
// Print commands: StarPRNT Command Specifications Rev. 4.20.
//
// Start:  node tools/risikotests/ap-002/cloudprnt-testserver.mjs
// Keys:   Enter = offer a test receipt · q + Enter = quit

import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline';

const PORT = Number(process.env.PORT ?? 8787);
const PATH = '/cloudprnt';
const MEDIA_TYPE = 'application/vnd.star.starprnt';
const MAX_BODY_BYTES = 64 * 1024;
const QR_CONTENT = 'https://example.com/fluvo-testbon';
const LINE_WIDTH_80MM = 48;

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

// The printer only understands single-byte code pages; 1252 holds umlauts and the euro sign.
function toCp1252(text) {
  const bytes = [];
  for (const char of text) {
    const code = char.codePointAt(0);
    if (char === '€') bytes.push(0x80);
    else if (code <= 0xff) bytes.push(code);
    else bytes.push(0x3f);
  }
  return bytes;
}

function line(text = '') {
  return [...toCp1252(text), LF];
}

function buildReceipt(jobNumber, now) {
  const qrData = toCp1252(QR_CONTENT);
  return Buffer.from([
    ESC,
    0x40, // initialise
    ESC,
    GS,
    0x74,
    32, // code page 1252
    ESC,
    GS,
    0x61,
    1, // centre
    ESC,
    0x69,
    1,
    1, // double high and wide
    ...line('TESTBON'),
    ESC,
    0x69,
    0,
    0,
    ...line(`Nr. ${jobNumber}`),
    ...line(now.toISOString()),
    ESC,
    GS,
    0x61,
    0, // left
    ...line('-'.repeat(LINE_WIDTH_80MM)),
    ESC,
    0x45, // bold on
    ...line('Umlaute: ÄÖÜ äöü ß'),
    ESC,
    0x46, // bold off
    ...line('1x Käse-Pizza, Größe L'),
    ...line('Preis: 12,50 €'),
    ...line('-'.repeat(LINE_WIDTH_80MM)),
    ...line('Erfundene Testdaten, keine Bestellung.'),
    ...line(),
    ESC,
    GS,
    0x61,
    1, // centre
    ESC,
    GS,
    0x79,
    0x53,
    0x30,
    2, // QR model 2
    ESC,
    GS,
    0x79,
    0x53,
    0x31,
    1, // error correction M
    ESC,
    GS,
    0x79,
    0x53,
    0x32,
    6, // cell size in dots
    ESC,
    GS,
    0x79,
    0x44,
    0x31,
    0,
    qrData.length & 0xff,
    qrData.length >> 8,
    ...qrData,
    ESC,
    GS,
    0x79,
    0x50, // print QR
    ...line(),
    ...line(QR_CONTENT),
    ESC,
    0x64,
    3, // feed to cutter, then partial cut
  ]);
}

let job = null;
let jobCounter = 0;
let lastPollAt = null;
let lastStatus = null;

function log(message) {
  console.log(`${new Date().toISOString().slice(11, 23)}  ${message}`);
}

function seconds(from, to) {
  return ((to - from) / 1000).toFixed(2);
}

function offerJob() {
  if (job) {
    log(`Bon ${job.number} wartet noch auf den Drucker, kein zweiter Auftrag.`);
    return;
  }
  jobCounter += 1;
  job = {
    number: jobCounter,
    token: `test-${jobCounter}`,
    offeredAt: Date.now(),
    fetchedAt: null,
    body: buildReceipt(jobCounter, new Date()),
  };
  log(`T0  Bon ${job.number} bereitgestellt, warte auf die nächste Abfrage.`);
}

function decodeStatus(raw) {
  if (typeof raw !== 'string') return 'unbekannt';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large')); // fluvo-pii-ok: fixed text, no request content
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handlePoll(req, res) {
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    // The parser's message quotes parts of the request, so it stays out of the log.
    log('POST nicht lesbar, antworte 400.');
    res.writeHead(400).end();
    return;
  }

  const now = Date.now();
  const gap = lastPollAt === null ? 'erste Abfrage' : `+${seconds(lastPollAt, now)} s`;
  lastPollAt = now;

  const status = decodeStatus(payload.statusCode);
  const asb = typeof payload.status === 'string' ? payload.status.trim() : '-';
  const changed = status !== lastStatus ? '  << Status geändert' : '';
  lastStatus = status;
  log(`POST ${gap}  Status: ${status}  ASB: ${asb}${changed}`);

  const answer = { jobReady: job !== null, mediaTypes: [MEDIA_TYPE] };
  if (job) answer.jobToken = job.token;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(answer));
}

function handleFetch(url, res) {
  if (!job) {
    log('GET ohne wartenden Bon, antworte 404.');
    res.writeHead(404).end();
    return;
  }
  const requested = url.searchParams.get('type');
  if (requested && requested !== MEDIA_TYPE) {
    log(`GET will Format ${requested}, antworte 415.`);
    res.writeHead(415).end();
    return;
  }
  if (job.fetchedAt === null) {
    job.fetchedAt = Date.now();
    log(`T1  Bon ${job.number} abgeholt, ${seconds(job.offeredAt, job.fetchedAt)} s nach T0.`);
  } else {
    log(`Bon ${job.number} erneut abgeholt, der Drucker hat ihn nochmal angefordert.`);
  }
  res.writeHead(200, { 'Content-Type': MEDIA_TYPE, 'Content-Length': job.body.length });
  res.end(job.body);
}

function handleConfirm(url, res) {
  const code = decodeStatus(url.searchParams.get('code'));
  if (!job) {
    log(`DELETE ohne wartenden Bon, Code: ${code}. Möglicher Doppeldruck.`);
    res.writeHead(200).end();
    return;
  }
  const now = Date.now();
  const sinceFetch = job.fetchedAt === null ? '-' : seconds(job.fetchedAt, now);
  log(`T2  Bon ${job.number} bestätigt, Code: ${code}`);
  log(
    `    T0→T1 ${job.fetchedAt === null ? '-' : seconds(job.offeredAt, job.fetchedAt)} s · T1→T2 ${sinceFetch} s · T0→T2 ${seconds(job.offeredAt, now)} s`,
  );
  log('    Zeit bis Papier fertig bitte von Hand stoppen. Enter = nächster Bon.');
  job = null;
  res.writeHead(200).end();
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://printer.invalid');
  if (url.pathname !== PATH) {
    log(`${req.method} auf unbekannten Pfad ${url.pathname}, antworte 404.`);
    res.writeHead(404).end();
    return;
  }
  if (req.method === 'POST') {
    handlePoll(req, res).catch((error) => {
      log(`Fehler bei POST: ${error.message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  } else if (req.method === 'GET') {
    handleFetch(url, res);
  } else if (req.method === 'DELETE') {
    handleConfirm(url, res);
  } else {
    log(`Unerwartete Methode ${req.method}, antworte 405.`);
    res.writeHead(405).end();
  }
});

server.on('error', (error) => {
  console.error(`Server konnte nicht starten: ${error.message}`);
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address)
    .sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));

  console.log('CloudPRNT-Testserver läuft. Mögliche Server-URLs für den Drucker:');
  for (const address of addresses) console.log(`  http://${address}:${PORT}${PATH}`); // fluvo-pii-ok: IP of this laptop, needed on screen
  console.log('Enter = Testbon bereitstellen · q + Enter = beenden\n');
});

createInterface({ input: process.stdin }).on('line', (input) => {
  if (input.trim().toLowerCase() === 'q') {
    server.close();
    process.exit(0);
  }
  offerJob();
});
