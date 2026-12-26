import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { baseImageFromDockerfile } from './image-check.mjs';

// Der echte Ablauf von cli.mjs mit Docker am Ersatz: Das Vergleichs-Image wird vor dem Vergleich geladen, und nur
// dieses Laden wird wiederholt — nie eine Suche und nie ein Fund.

const BASE = baseImageFromDockerfile(
  readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8'),
  'ops',
);
const IMAGE = 'fluvo-ops:erfunden';
const HICCUP =
  'Error response from daemon: Get "https://registry.invalid/v2/": TLS handshake timeout';
const file = (name) => fileURLToPath(new URL(name, import.meta.url));

function checkImage(signal, env, target = 'ops') {
  const child = spawn(
    process.execPath,
    [
      '--import',
      new URL('./fake-docker.test-support.mjs', import.meta.url).href,
      file('cli.mjs'),
      IMAGE,
      target,
    ],
    {
      signal,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PGHOST: 'db.invalid',
        PGPORT: '5432',
        PGDATABASE: 'erfunden_image_check',
        FLOVU_MIGRATOR_USER: 'erfunden',
        FLOVU_MIGRATOR_PASSWORD: 'erfunden-passwort',
        FLOVU_APP_USER: 'erfunden',
        FLOVU_APP_PASSWORD: 'erfunden-passwort',
        ...env,
      },
    },
  );
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      const lines = output.split('\n');
      const calls = lines
        .filter((line) => line.startsWith('CALL '))
        .map((line) => JSON.parse(line.slice('CALL '.length)));
      const text = lines.filter((line) => !line.startsWith('CALL ')).join('\n');
      resolve({ code, calls, text });
    });
  });
}

describe('a container Docker does not start', () => {
  it('ends the check with the reason and the next step instead of a finding', async ({
    signal,
  }) => {
    const { code, text } = await checkImage(signal, {
      FAKE_NOT_STARTED: 'apps/api/ops/migrate.ts',
    });
    expect(code).toBe(1);
    expect(text).toContain(
      'Docker hat den Container nicht gestartet: docker: Error response from daemon: no space left on device',
    );
    expect(text).toContain('kein Befund am geprüften Image');
    expect(text).toContain('wiederholen');
    expect(text).not.toContain('Umbau-Läufer endet mit Exit-Code');
  });

  it('never shows a database password in the reason', async ({ signal }) => {
    const { text } = await checkImage(signal, {
      FAKE_NOT_STARTED: 'apps/api/ops/migrate.ts',
      FAKE_NOT_STARTED_REASON: 'invalid value FLOVU_MIGRATOR_PASSWORD=erfunden-passwort',
    });
    expect(text).toContain('invalid value FLOVU_MIGRATOR_PASSWORD=***');
    expect(text).not.toContain('erfunden-passwort');
  });
});

describe('the failed starts of the image check', () => {
  it('include the operator command in the program image', async ({ signal }) => {
    const { calls } = await checkImage(signal, {}, 'app');
    const starts = calls.filter((args) => args.includes('apps/api/ops/operator-account.ts'));
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.every((args) => args[0] === 'run' && args.includes(IMAGE))).toBe(true);
  });
});

const comparisons = (calls) => calls.filter((args) => args.join(' ').includes('%y %m'));
const isPull = (args) => args[0] === 'pull';

describe('comparison image of the image check', () => {
  it('survives a short network failure and loads before it compares', async ({ signal }) => {
    const { calls, text } = await checkImage(signal, {
      FAKE_PULLS: JSON.stringify([HICCUP, HICCUP, '']),
    });
    expect(calls.filter(isPull)).toHaveLength(3);
    expect(calls.findLastIndex(isPull)).toBeLessThan(calls.indexOf(comparisons(calls)[0]));
    expect(text).toMatch(/ok +Außerhalb von \/app/);
  });

  it('ends with the reason when the network stays down, and compares nothing', async ({
    signal,
  }) => {
    const { code, calls, text } = await checkImage(signal, {
      FAKE_PULLS: JSON.stringify([HICCUP, HICCUP, HICCUP]),
    });
    expect(code).toBe(1);
    expect(calls.filter(isPull)).toHaveLength(3);
    expect(comparisons(calls)).toEqual([]);
    expect(text).toContain('Netz oder Registry');
    expect(text).toContain('TLS handshake timeout');
    expect(text).not.toContain('Exit-Code 125');
  });

  it('reports a finding from the first comparison, also after a repeated load', async ({
    signal,
  }) => {
    const { code, calls, text } = await checkImage(signal, {
      FAKE_PULLS: JSON.stringify([HICCUP, '']),
      FAKE_NODE_SIZE: '11',
    });
    expect(code).toBe(1);
    expect(text).toMatch(/FEHLER Außerhalb von \/app gegenüber der Basis: \/usr\/local\/bin\/node/);
    expect(comparisons(calls).map((args) => (args.includes(BASE) ? 'base' : 'own'))).toEqual([
      'base',
      'own',
    ]);
  });

  it.for([
    ['ops', 'apps/api/ops/migrate.ts'],
    ['app', '-d'],
  ])(
    'never lets docker load an image while a check container starts: %s',
    async ([target, last], { signal }) => {
      const { calls } = await checkImage(signal, { FAKE_PULLS: JSON.stringify(['']) }, target);
      const runs = calls.filter((args) => args[0] === 'run');
      // Der letzte Container dieses Ziels ist dabei, der Ablauf brach also nicht vorher ab.
      expect(runs.some((args) => args.includes(last))).toBe(true);
      for (const args of runs) expect(args.join(' ')).toContain('--pull never');
    },
  );
});
