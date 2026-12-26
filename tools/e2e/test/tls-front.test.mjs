import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createServer, get as httpGet } from 'node:http';
import { request } from 'node:https';
import { connect, createServer as createTcpServer } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { throwawayCertificate, tlsFront } from '../tls-front.mjs';

const hasOpenssl = spawnSync('openssl', ['version']).status === 0;

const running = [];
afterEach(() => {
  for (const server of running.splice(0)) server.close();
});

async function listening(server) {
  running.push(server);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return server.address().port;
}

function answer(port, options = {}) {
  return new Promise((done, fail) => {
    const call = request(
      { host: '127.0.0.1', port, rejectUnauthorized: false, agent: false, ...options },
      (response) => {
        let body = '';
        response.on('data', (part) => (body += part));
        response.on('end', () => done({ headers: response.headers, body }));
      },
    );
    call.on('error', fail);
    call.end('{"a":1}');
  });
}

// Unter Windows liegt `openssl` nur in der Git-Bash im Suchpfad. Fehlt es in der CI, soll das auffallen.
describe.skipIf(!hasOpenssl && !process.env.CI)('tlsFront', () => {
  it('hands request and answer on unchanged, with the host the browser asked for', async () => {
    const app = createServer((incoming, response) => {
      let body = '';
      incoming.on('data', (part) => (body += part));
      incoming.on('end', () => {
        response.setHeader('set-cookie', '__Host-x=1; Path=/; Secure');
        response.end(
          JSON.stringify({ host: incoming.headers.host, method: incoming.method, body }),
        );
      });
    });
    const port = await listening(tlsFront(throwawayCertificate(), await listening(app)));

    const { headers, body } = await answer(port, { method: 'POST' });

    expect(headers['set-cookie']).toEqual(['__Host-x=1; Path=/; Secure']);
    expect(JSON.parse(body)).toEqual({
      host: `127.0.0.1:${port}`,
      method: 'POST',
      body: '{"a":1}',
    });
  });

  it('ends the call when the server behind it breaks off, instead of hanging', async () => {
    const app = await listening(createTcpServer((socket) => socket.resetAndDestroy()));
    const port = await listening(tlsFront(throwawayCertificate(), app));

    await expect(answer(port)).rejects.toThrow();
  });

  it('survives a page that breaks off, and tells the server behind it', async () => {
    let told;
    const closed = new Promise((done) => (told = done));
    const app = createTcpServer((socket) => {
      socket.on('error', () => {}).on('close', told);
      socket.write('open');
    });
    const port = await listening(tlsFront(throwawayCertificate(), await listening(app)));
    const wire = connect(port, '127.0.0.1');
    const page = connectTls({ socket: wire, rejectUnauthorized: false }).on('error', () => {});
    await new Promise((done) => page.once('data', done));

    wire.resetAndDestroy();

    await closed;
  });

  it('speaks no plain text', async () => {
    const port = await listening(tlsFront(throwawayCertificate(), 1));
    const plain = new Promise((done, fail) =>
      httpGet({ host: '127.0.0.1', port, agent: false }, done).on('error', fail),
    );
    await expect(plain).rejects.toThrow();
  });

  it('gets a new certificate each time, for this machine and one day only', () => {
    const [one, two] = [throwawayCertificate(), throwawayCertificate()];
    const read = new X509Certificate(one.cert);
    expect(one.key.equals(two.key)).toBe(false);
    expect(read.subjectAltName).toBe('IP Address:127.0.0.1');
    // Auf eine Sekunde: OpenSSL liest die Uhr für Anfang und Ende getrennt.
    expect((Date.parse(read.validTo) - Date.parse(read.validFrom)) / 86_400_000).toBeCloseTo(1, 4);
  });
});
