import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));

/** Startet das Cockpit auf einem freien Port, den das System vergibt, und liefert ihn. */
async function start(signal) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
    signal,
  });
  child.on('error', () => {});
  onTestFinished(() => void child.kill());
  const [line] = await once(child.stdout, 'data', { signal });
  return Number(/localhost:(\d+)/.exec(String(line))[1]);
}

async function get(port, host, path = '/', address = '127.0.0.1') {
  const call = request({ host: address, port, path, headers: { host } }).end();
  const [response] = await once(call, 'response');
  return { status: response.statusCode, body: await text(response) };
}

describe('Cockpit', () => {
  it('antwortet unter localhost und 127.0.0.1 mit dem eigenen Port', async ({ signal }) => {
    const port = await start(signal);
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      const { status, body } = await get(port, host);
      expect(status, host).toBe(200);
      expect(body, host).toContain('<html');
    }
  });

  it('nimmt nur lokale Adressen an, alles andere bleibt ohne Inhalt', async ({ signal }) => {
    const port = await start(signal);
    const others = [
      `example.test:${port}`,
      `localhost.example.test:${port}`,
      `[::1]:${port}`,
      'localhost',
      `localhost:${port + 1}`,
    ];
    for (const host of others) {
      for (const path of ['/', '/api/state', '/api/file?path=README.md', '/unknown']) {
        expect(await get(port, host, path), `${host} ${path}`).toEqual({ status: 403, body: '' });
      }
    }
  });

  it('beantwortet eine unlesbare Anfrage mit 400 und läuft weiter', async ({ signal }) => {
    const port = await start(signal);
    expect((await get(port, `localhost:${port}`, '//')).status).toBe(400);
    expect((await get(port, `localhost:${port}`)).status).toBe(200);
  });

  it('lauscht nur auf 127.0.0.1', async ({ signal }) => {
    const port = await start(signal);
    // Auch 127.0.0.2 ist dieser Rechner: Wer auf allen Schnittstellen lauscht, antwortet dort.
    await expect(get(port, `localhost:${port}`, '/', '127.0.0.2')).rejects.toThrow(/ECONNREFUSED/);
  });
});
