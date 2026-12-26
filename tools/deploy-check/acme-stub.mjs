// Attrappe einer Zertifikatsstelle für `pnpm check:deploy`: spricht so viel ACME (RFC 8555), dass der Türsteher sein
// Zertifikat mit derselben Prüfung über Port 80 holt wie bei Let's Encrypt. Läuft nur in der Probe, in einem
// Wegwerf-Container neben dem Türsteher (Node und openssl aus dem Sicherungs-Image, kein zusätzliches Image). Ihr
// Zertifikat legt stack.mjs je Lauf frisch an und bindet es ein: Damit weist sie sich gegenüber dem Türsteher aus, und
// damit stellt sie aus. Vertrauen schenkt ihm nur die Kopie des Türstehers in dieser Probe.
//
//   node acme-stub.mjs             startet die Attrappe auf Port 14000
//   node acme-stub.mjs peer <name> fragt den Türsteher unter <name> an und nennt sein Zertifikat (eine JSON-Zeile)
//
// Je Auftrag, Ausstellung und Ablehnung eine Zeile auf stdout. Solange /tmp/refuse liegt, scheitert jede Prüfung — so wie
// echt, wenn die Adresse noch auf einen anderen Server zeigt. Nicht geprüft werden die Signaturen der Anfragen: Es geht um
// den Weg des Türstehers, nicht um die Zertifikatsstelle.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { connect } from 'node:tls';

const PORT = 14000;
const BASE = `https://zertifikatsstelle:${PORT}`;
// Der Türsteher im gemeinsamen Netz: Eingang für Port 80 und für HTTPS (deploy/server/proxy/traefik.yml).
const PROXY = { host: 'proxy', http: 8080, https: 8443 };
const CA_KEY = '/stub/ca-key.pem';
const CA_CERT = '/stub/ca-cert.pem';
const REFUSE = '/tmp/refuse';
const VALID_DAYS = '90';
const TIMEOUT_MS = 10_000;

const id = () => randomBytes(16).toString('base64url');
const openssl = (args) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'ignore'] });
const decode = (text) => Buffer.from(text, 'base64url');

// --- Anfrage als Gegenstelle ------------------------------------------------------------------------

/** Zertifikat, das der Türsteher unter `name` zeigt; `trusted`: von dieser Attrappe ausgestellt und auf den Namen. */
function peer(name) {
  return new Promise((resolve) => {
    const socket = connect(
      {
        host: PROXY.host,
        port: PROXY.https,
        servername: name,
        ca: readFileSync(CA_CERT),
        rejectUnauthorized: false,
        timeout: TIMEOUT_MS,
      },
      () => {
        const { issuer } = socket.getPeerCertificate();
        resolve({ answered: true, trusted: socket.authorized, issuer: issuer?.CN ?? '' });
        socket.end();
      },
    );
    const none = () => {
      socket.destroy();
      resolve({ answered: false });
    };
    socket.on('error', none);
    socket.on('timeout', none);
  });
}

// --- Zertifikatsstelle ------------------------------------------------------------------------------

const accounts = new Map();
const orders = new Map();
const byToken = new Map();

// Fingerabdruck des Konto-Schlüssels (RFC 7638): nur die Pflichtfelder, in dieser Reihenfolge.
function thumbprint(jwk) {
  const fields = jwk.kty === 'EC' ? ['crv', 'kty', 'x', 'y'] : ['e', 'kty', 'n'];
  const canonical = JSON.stringify(Object.fromEntries(fields.map((name) => [name, jwk[name]])));
  return createHash('sha256').update(canonical).digest('base64url');
}

// Die Prüfung über Port 80, mit dem Rechnernamen des Auftrags; die Adresse kommt aus dem Netz der Probe statt aus dem DNS.
function answerOnPort80(name, token) {
  return new Promise((resolve) => {
    const call = request(
      {
        host: PROXY.host,
        port: PROXY.http,
        path: `/.well-known/acme-challenge/${token}`,
        headers: { Host: name },
        timeout: TIMEOUT_MS,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8').on('data', (chunk) => (body += chunk));
        response.on('end', () => resolve(response.statusCode === 200 ? body.trim() : undefined));
      },
    );
    call.on('error', () => resolve(undefined));
    call.on('timeout', () => call.destroy(new Error('timeout')));
    call.end();
  });
}

function issue(order, csr) {
  const base = `/tmp/${order.id}`;
  // `openssl x509 -req` liest den Antrag in dieser Fassung nur als PEM.
  const lines = csr.toString('base64').match(/.{1,64}/g) ?? [];
  const label = 'CERTIFICATE REQUEST-----';
  writeFileSync(
    `${base}.csr`,
    [`-----BEGIN ${label}`, ...lines, `-----END ${label}`, ''].join('\n'),
  );
  writeFileSync(`${base}.ext`, `subjectAltName=${order.names.map((n) => `DNS:${n}`).join(',')}\n`);
  const leaf = openssl([
    ...['x509', '-req', '-in', `${base}.csr`, '-extfile', `${base}.ext`],
    ...['-CA', CA_CERT, '-CAkey', CA_KEY, '-set_serial', `0x${randomBytes(8).toString('hex')}`],
    ...['-days', VALID_DAYS],
  ]);
  return `${leaf}${readFileSync(CA_CERT, 'utf8')}`;
}

const orderBody = (order) => ({
  status: order.status,
  identifiers: order.names.map((value) => ({ type: 'dns', value })),
  authorizations: order.challenges.map((challenge) => `${BASE}/authz/${challenge.token}`),
  finalize: `${BASE}/finalize/${order.id}`,
  ...(order.chain === undefined ? {} : { certificate: `${BASE}/certificate/${order.id}` }),
});
const challengeBody = (challenge) => ({
  type: 'http-01',
  url: `${BASE}/challenge/${challenge.token}`,
  token: challenge.token,
  status: challenge.status,
  ...(challenge.status === 'invalid'
    ? { error: { type: 'urn:ietf:params:acme:error:unauthorized', detail: 'refused' } }
    : {}),
});

async function handle(path, jws) {
  const [, action, key] = path.split('/');
  const header = JSON.parse(decode(jws.protected));
  const payload = jws.payload === '' ? undefined : JSON.parse(decode(jws.payload));
  if (action === 'new-account') {
    const url = `${BASE}/account/${id()}`;
    accounts.set(url, thumbprint(header.jwk));
    return { status: 201, location: url, body: { status: 'valid' } };
  }
  if (action === 'new-order') {
    const names = payload.identifiers.map((identifier) => identifier.value);
    const order = { id: id(), names, status: 'pending', challenges: [] };
    for (const name of names) {
      const challenge = { token: id(), name, order, status: 'pending' };
      order.challenges.push(challenge);
      byToken.set(challenge.token, challenge);
    }
    orders.set(order.id, order);
    console.log(`auftrag ${names.join(' ')}`);
    return { status: 201, location: `${BASE}/order/${order.id}`, body: orderBody(order) };
  }
  const challenge = byToken.get(key);
  if (action === 'authz' && challenge !== undefined) {
    return {
      body: {
        identifier: { type: 'dns', value: challenge.name },
        status: challenge.status,
        challenges: [challengeBody(challenge)],
      },
    };
  }
  if (action === 'challenge' && challenge !== undefined) {
    const { name, token, order } = challenge;
    const expected = `${token}.${accounts.get(header.kid)}`;
    const good = !existsSync(REFUSE) && (await answerOnPort80(name, token)) === expected;
    challenge.status = good ? 'valid' : 'invalid';
    if (!good) order.status = 'invalid';
    else if (order.challenges.every((each) => each.status === 'valid')) order.status = 'ready';
    if (!good) console.log(`abgelehnt ${name}`);
    return { link: `<${BASE}/authz/${token}>;rel="up"`, body: challengeBody(challenge) };
  }
  const order = orders.get(key);
  if (action === 'order' && order !== undefined) return { body: orderBody(order) };
  if (action === 'finalize' && order?.status === 'ready') {
    order.chain = issue(order, decode(payload.csr));
    order.status = 'valid';
    console.log(`ausgestellt ${order.names.join(' ')}`);
    return { location: `${BASE}/order/${order.id}`, body: orderBody(order) };
  }
  if (action === 'certificate' && order?.chain !== undefined) return { chain: order.chain };
  return { status: 404, body: { type: 'urn:ietf:params:acme:error:malformed' } };
}

function serve() {
  const identity = { key: readFileSync(CA_KEY), cert: readFileSync(CA_CERT) };
  const server = createServer(identity, async (incoming, response) => {
    const path = incoming.url ?? '/';
    response.setHeader('Replay-Nonce', id());
    if (incoming.method === 'GET' && path === '/directory') {
      const url = (name) => `${BASE}/${name}`;
      response.setHeader('Content-Type', 'application/json');
      response.end(
        JSON.stringify({
          newNonce: url('new-nonce'),
          newAccount: url('new-account'),
          newOrder: url('new-order'),
          revokeCert: url('revoke-cert'),
          keyChange: url('key-change'),
        }),
      );
      return;
    }
    if (incoming.method !== 'POST') {
      response.end();
      return;
    }
    try {
      let text = '';
      for await (const chunk of incoming) text += chunk;
      const answer = await handle(path, JSON.parse(text));
      response.statusCode = answer.status ?? 200;
      if (answer.location !== undefined) response.setHeader('Location', answer.location);
      if (answer.link !== undefined) response.setHeader('Link', answer.link);
      response.setHeader(
        'Content-Type',
        answer.chain === undefined ? 'application/json' : 'application/pem-certificate-chain',
      );
      response.end(answer.chain ?? JSON.stringify(answer.body));
    } catch (error) {
      console.log(
        `fehler ${path.split('/')[1]} ${error instanceof Error ? error.name : 'unbekannt'}`,
      );
      response.statusCode = 500;
      response.end('{}');
    }
  });
  server.listen(PORT, () => console.log('bereit'));
  process.once('SIGTERM', () => process.exit(0));
}

const [mode, name] = process.argv.slice(2);
if (mode === undefined) serve();
else if (mode === 'peer' && name !== undefined) console.log(JSON.stringify(await peer(name)));
else process.exitCode = 2;
