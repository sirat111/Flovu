// deploy.sh bricht vor jedem Schritt ab.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import { it, MIGRATED, STEPS, SUITE } from './deploy-script.test-support.mjs';
import {
  digest,
  ENV_VALUE_MARKER,
  envText,
  release,
  SWAPS_HEADER,
  withoutSbin,
} from './fake-server.test-support.mjs';

describe('deploy.sh refuses before any step', SUITE, () => {
  const good = release('B');
  const hex = 'c'.repeat(64);
  const SWAP = `${SWAPS_HEADER}/swapfile                               file\t\t2097148\t\t0\t\t-2\n`;

  const running = async (server, w) => {
    await w.deployOk('A');
    server.resetCalls();
    return w.snapshot();
  };
  function expectRefusedBeforeWork(w, result, before) {
    expect(result.code).not.toBe(0);
    for (const step of [...STEPS, 'stop']) expect(w.steps()).not.toContain(step);
    w.expectUntouched(before);
  }

  it.for([
    { label: 'a foreign key', pairs: { ...good, FLOVU_OTHER_IMAGE: good.FLOVU_APP_IMAGE } },
    {
      label: 'a missing key',
      pairs: { FLOVU_APP_IMAGE: good.FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE: good.FLOVU_OPS_IMAGE },
    },
    {
      label: 'a tag instead of a digest',
      pairs: { ...good, FLOVU_APP_IMAGE: 'registry.flovu.test/fluvo/app:latest' },
    },
    {
      label: 'a short digest',
      pairs: { ...good, FLOVU_OPS_IMAGE: `registry.flovu.test/fluvo/ops@sha256:${hex.slice(1)}` },
    },
    {
      label: 'a long digest',
      pairs: { ...good, FLOVU_OPS_IMAGE: `registry.flovu.test/fluvo/ops@sha256:${hex}c` },
    },
    {
      label: 'another algorithm',
      pairs: { ...good, FLOVU_BACKUP_IMAGE: `registry.flovu.test/fluvo/backup@sha512:${hex}` },
    },
    {
      label: 'a name that starts with a dash',
      pairs: { ...good, FLOVU_APP_IMAGE: `-f/app@sha256:${hex}` },
    },
    { label: 'an empty value', pairs: { ...good, FLOVU_BACKUP_IMAGE: '' } },
  ])('refuses a release file with $label', async ({ pairs }, { server, w }) => {
    const before = await running(server, w);
    const result = await server.deploy([server.writeRelease('release-bad.env', envText(pairs))]);
    expectRefusedBeforeWork(w, result, before);
  });

  it('never runs what a release file carries', async ({ server, w }) => {
    const before = await running(server, w);
    const pwned = `${server.dir}/pwned`.replaceAll('\\', '/');
    const text = envText({ ...good, FLOVU_APP_IMAGE: `${good.FLOVU_APP_IMAGE}$(touch ${pwned})` });
    const result = await server.deploy([
      server.writeRelease('release-bad.env', `${text}touch ${pwned}\n`),
    ]);
    expectRefusedBeforeWork(w, result, before);
    expect(server.exists('pwned')).toBe(false);
  });

  it('refuses a missing release file and a call without one', async ({ server, w }) => {
    const before = await running(server, w);
    const missing = `${server.dir}/missing.env`.replaceAll('\\', '/');
    expectRefusedBeforeWork(w, await server.deploy([missing]), before);
    expectRefusedBeforeWork(w, await server.deploy([]), before);
  });

  it('refuses an unknown option', async ({ server, w }) => {
    const before = await running(server, w);
    expectRefusedBeforeWork(w, await server.deploy(['--force', server.releaseFile('B')]), before);
  });

  it.for(['FLOVU_DEPLOY_STATE_DIR', 'FLOVU_DEPLOY_ENV_FILE'])(
    'refuses without %s',
    async (name, { server, w }) => {
      const before = await running(server, w);
      const result = await server.deploy([server.releaseFile('B')], { unset: [name] });
      expectRefusedBeforeWork(w, result, before);
    },
  );

  it('names an old setting in the server environment file, never its value', async ({
    server,
    w,
  }) => {
    const before = await running(server, w);
    server.setServerEnv(
      `${envText(server.serverEnvValues)}FLUVO_SECRETS_DIR=/srv/${ENV_VALUE_MARKER}\n`,
    );
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLUVO_SECRETS_DIR');
    expect(result.output).not.toContain(ENV_VALUE_MARKER);
  });

  it('names an old setting in the shell, never its value', async ({ server, w }) => {
    const before = await running(server, w);
    const result = await server.deploy([server.releaseFile('B')], {
      env: { FLUVO_PORT: ENV_VALUE_MARKER, FLUVO_OPS_IMAGE: ENV_VALUE_MARKER },
    });
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('FLUVO_PORT');
    expect(result.output).toContain('FLUVO_OPS_IMAGE');
    expect(result.output).not.toContain(ENV_VALUE_MARKER);
  });

  it('goes by the list of old names, not by the prefix', async ({ server, w }) => {
    await running(server, w);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('B')], {
      env: { FLUVO_BUSINESS_BRAIN: 'C:/vault-placeholder' },
    });
    expect(result.code, result.output).toBe(0);
  });

  it('refuses while a swap area is active', async ({ server, w }) => {
    const before = await running(server, w);
    server.control('swaps', SWAP);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('Auslagerung (swap) ist aktiv');
  });

  it.for([
    { label: 'is missing', text: undefined },
    { label: 'is empty', text: '' },
    { label: 'has no header line', text: '/swapfile file 2097148 0 -2\n' },
  ])('refuses when the list of swap areas $label', async ({ text }, { server, w }) => {
    const before = await running(server, w);
    if (text === undefined) server.clearControl('swaps');
    else server.control('swaps', text);
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    expect(result.output).toContain('Auslagerung (swap) nicht prüfbar');
  });

  it('checks swap without any sbin folder in the search path', async ({ server, w }) => {
    const path = server.searchPath();
    expect(withoutSbin(path)).toBe(path);
    await running(server, w);
    server.control('swaps', SWAP);
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.output).toContain('Auslagerung (swap) ist aktiv');
    expect(result.output).not.toContain('nicht prüfbar');
  });

  it('goes on with a loud warning when --allow-swap overrides an active swap area', async ({
    server,
    w,
  }) => {
    await running(server, w);
    server.control('swaps', SWAP);
    const result = await w.deployOk('B', 0, ['--allow-swap']);
    expect(result.output).toMatch(/swap|Auslagerung/i);
    expect(result.output).toContain('übergangen wegen --allow-swap');
  });

  it('refuses while another run holds the lock', async ({ server, w }) => {
    const before = await running(server, w);
    const linesBefore = server.logLines();
    server.control('lock-busy');
    const result = await server.deploy([server.releaseFile('B')]);
    expectRefusedBeforeWork(w, result, before);
    // Der laufende Lauf schreibt sein Protokoll selbst.
    expect(server.logLines()).toEqual(linesBefore);
  });
});
