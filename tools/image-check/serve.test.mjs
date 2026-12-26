import { spawn } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Der echte Ablauf von serve.mjs mit Docker am Ersatz. Als Zertifikat und Schlüssel genügt irgendeine Datei, die es gibt.

const SELF = fileURLToPath(import.meta.url);

async function serve(signal, env = {}) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      new URL('./fake-docker.test-support.mjs', import.meta.url).href,
      fileURLToPath(new URL('./serve.mjs', import.meta.url)),
    ],
    {
      signal,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PGDATABASE: 'erfunden',
        FLOVU_APP_USER: 'erfunden',
        FLOVU_APP_PASSWORD: 'erfunden-passwort',
        FLOVU_TLS_CERT_FILE: SELF,
        FLOVU_TLS_KEY_FILE: SELF,
        ...env,
      },
    },
  );
  const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
  const calls = stdout
    .split('\n')
    .filter((line) => line.startsWith('CALL '))
    .map((line) => JSON.parse(line.slice('CALL '.length)));
  return { runs: calls.filter((args) => args[0] === 'run'), stderr };
}

describe('image:serve', () => {
  it('starts only the image on this machine and never lets docker load one', async ({ signal }) => {
    const { runs } = await serve(signal);
    expect(runs).toHaveLength(1);
    expect(runs[0].join(' ')).toContain('--pull never');
  });

  it('says so and starts nothing when the image is not there', async ({ signal }) => {
    const { runs, stderr } = await serve(signal, { FAKE_NO_IMAGE: '1' });
    expect(runs).toEqual([]);
    expect(stderr).toContain('fluvo-app:local');
    expect(stderr).toMatch(/zuerst bauen/);
  });
});
