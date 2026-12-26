// rollback.sh ohne die Fälle der Erlaubnisliste (rollback-operator-allow.test.mjs).
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import {
  it,
  MIGRATED,
  rollbackRefused,
  SUITE,
  twoReleases,
} from './deploy-script.test-support.mjs';
import {
  APP_ENV_VALUES,
  ENV_VALUE_MARKER,
  envText,
  LEAK_MARKER,
  parseEnv,
  release,
  SECRET_MARKER,
} from './fake-server.test-support.mjs';
import { ALLOW, ALLOW_ADDRESS } from './operator-allow-cases.test-support.mjs';

describe('rollback.sh', SUITE, () => {
  it('refuses without a previous release and starts nothing', async ({ server, w }) => {
    await w.deployOk('A');
    server.resetCalls();
    const before = w.snapshot();
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('refuses on an empty state folder', async ({ server, w }) => {
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
  });

  it('starts the previous release, checks health and swaps the release files', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    const ups = w.of('up');
    expect(ups.length).toBeGreaterThan(0);
    for (const up of ups) {
      expect(up.app).toBe(release('A').FLOVU_APP_IMAGE);
      expect(up.args).toMatch(/--wait( |$)/);
      expect(up.secrets).toBe(server.serverEnvValues.FLOVU_SECRETS_DIR);
    }
    expect(w.workSteps().at(-1)).toBe('health');
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('A'));
    expect(parseEnv(server.stateFile('release.previous.env'))).toEqual(release('B'));
    expect(server.logLines()).toHaveLength(3);
    expect(w.lastLog()).toMatch(/\brollback\b/);
    expect(w.lastLog()).toMatch(/\bok\b/);
    expect(w.lastLog()).toContain(`app=${release('A').FLOVU_APP_IMAGE}`);
  });

  it('never pulls, backs up, migrates or restores', async ({ server, w }) => {
    await twoReleases(w, 2);
    server.resetCalls();
    await server.rollback();
    expect(server.dockerCalls().length).toBeGreaterThan(0);
    // Die Prüfung der Compose-Konfiguration (`config`) liest nur und startet nichts.
    for (const call of server.dockerCalls()) {
      expect(['config', 'up', 'health', 'stop', 'other']).toContain(call.step);
      expect(call.args).not.toMatch(/restore|pg_restore|psql|migrate|\brun\b/);
    }
  });

  // Die Aufstellung verlangt den Namen des Betreiber-Bereichs; ohne ihn scheitert jeder Compose-Aufruf. Der
  // Rückroll sagt das vor dem Start, statt die vorige Fassung für krank zu halten.
  it('refuses before any start when the operator host name is missing, and says which setting', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    const { FLOVU_OPERATOR_HOST: _dropped, ...rest } = server.serverEnvValues;
    server.setServerEnv(envText(rest));
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expect(w.steps()).not.toContain('stop');
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
    expect(result.output).not.toMatch(/nicht gesund/);
    w.expectUntouched(before);
    w.expectLeakFree(result.output);
  });

  // Die Aufstellung gibt dem Programm immer Betreiber-Name und -Rolle mit; eine vorige Fassung, die den Betreiber-Bereich
  // schon kennt, startet ohne Passwort und Schlüssel nicht. Der Rückroll sagt das vor dem Start, mit dem Feldnamen.
  it.for([
    {
      label: 'the operator fields',
      app: `PROBE_SECRET=${SECRET_MARKER}\n`,
      field: 'FLOVU_OPERATOR_PASSWORD',
    },
    {
      label: 'the second factor key',
      app: envText({
        PROBE_SECRET: SECRET_MARKER,
        FLOVU_OPERATOR_PASSWORD: APP_ENV_VALUES.FLOVU_OPERATOR_PASSWORD,
      }),
      field: 'FLOVU_OPERATOR_TOTP_KEY',
    },
  ])(
    'refuses before any start when app.env lacks $label, naming the field without its value',
    async ({ app, field }, { server, w }) => {
      await twoReleases(w);
      server.resetCalls();
      const before = w.snapshot();
      server.setSecretFile('app', app);
      const result = await server.rollback();
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(field);
      expect(result.output).not.toMatch(/nicht gesund/);
      expect(w.steps()).not.toContain('up');
      expect(w.steps()).not.toContain('stop');
      expect(server.runningApp()).toBe(release('B').FLOVU_APP_IMAGE);
      w.expectUntouched(before);
      w.expectLeakFree(result.output);
    },
  );

  // Die Form von Passwort und Schlüssel braucht der Start der vorigen Fassung; sie bleibt hart geprüft.
  it.for([
    { label: 'a short password', field: 'FLOVU_OPERATOR_PASSWORD', value: `${SECRET_MARKER}x` },
    {
      label: 'a key in plain base64',
      field: 'FLOVU_OPERATOR_TOTP_KEY',
      value: `${'k'.repeat(41)}+/`,
    },
  ])(
    'refuses before any start when app.env has $label, naming the field without its value',
    async ({ field, value }, { server, w }) => {
      await twoReleases(w);
      server.resetCalls();
      const before = w.snapshot();
      server.setSecretFile('app', envText({ ...APP_ENV_VALUES, [field]: value }));
      const result = await server.rollback();
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(field);
      expect(w.steps()).not.toContain('up');
      w.expectUntouched(before);
      w.expectLeakFree(result.output);
      expect(result.output).not.toContain(value);
    },
  );

  // Der Rückroll bringt die Restaurants zurück. Nur der Abgleich des Betreiber-Passworts mit db.env hält ihn nicht auf und
  // wird zur lauten Warnung (ADR 0071 Nachtrag 2026-12-11; deploy.sh bleibt streng).
  const expectRolledBackWithWarning = (server, w, result) => {
    expect(result.code, result.output).toBe(0);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(parseEnv(server.stateFile('release.env'))).toEqual(release('A'));
    expect(w.lastLog()).toMatch(/\brollback ok\b/);
    expect(result.output).toMatch(/WARNUNG: .*Betreiber/);
    expect(result.output).toMatch(/Fertig mit Warnung/);
    w.expectLeakFree(result.output);
  };

  it('rolls back with a loud warning when the operator password in app.env differs from the one in db.env', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    const other = `${SECRET_MARKER}${'q'.repeat(45)}`;
    server.setSecretFile(
      'db',
      envText({ PROBE_SECRET: SECRET_MARKER, FLOVU_OPERATOR_PASSWORD: other }),
    );
    const result = await server.rollback();
    expectRolledBackWithWarning(server, w, result);
    expect(result.output).toMatch(/WARNUNG: .*FLOVU_OPERATOR_PASSWORD.*db\.env/);
    expect(result.output).not.toContain(other);
    expect(result.output).not.toContain(APP_ENV_VALUES.FLOVU_OPERATOR_PASSWORD);
  });

  // Ohne db.env startet die Datenbank nicht, und das Passwort der Betreiber-Rolle ließe sich nicht abgleichen.
  it('refuses before any start when db.env is missing', async ({ server, w }) => {
    const result = await rollbackRefused(server, w, () => server.removeSecretFile('db'));
    expect(result.output).toMatch(/Abbruch: .*db\.env/);
  });

  it('rolls back with a valid operator allow list and says plainly done', async ({ server, w }) => {
    await twoReleases(w);
    server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: `${ALLOW_ADDRESS}/32` }));
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(result.output).toMatch(/Fertig: app=/);
    expect(result.output).not.toContain(ALLOW_ADDRESS);
  });

  it('says plainly done when nothing about the operator area is off', async ({ server, w }) => {
    await twoReleases(w);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toMatch(/WARNUNG: .*Betreiber/);
    expect(result.output).toMatch(/Fertig: app=/);
  });

  it('warns with the number of migrations applied since the previous release', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 2);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/\b2 Migration/);
    expect(result.output).toMatch(/Datenbank bleibt umgebaut/);
  });

  it('counts the migrations of a failed deployment after the previous release, too', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 2);
    server.control('unhealthy', `${release('C').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(3));
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    server.clearControl('unhealthy');
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
    expect(result.output).toMatch(/\b5 Migration/);
  });

  it('warns that the database may be migrated when a later run left the count unknown', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 0);
    server.control('out-migrate', 'connect\n');
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/Datenbank könnte umgebaut sein/);
  });

  it('does not warn when no migration ran since the previous release', async ({ server, w }) => {
    await w.deployOk('A', 4);
    await w.deployOk('B', 0);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toMatch(/Datenbank bleibt umgebaut/);
  });

  it('keeps the release files when the previous release does not become healthy', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    const before = w.snapshot();
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    w.expectUntouched(before);
    expect(w.lastLog()).toMatch(/\brollback\b/);
    expect(w.lastLog()).toMatch(/\bfehler\b/);
  });

  it('refuses an old setting name in the server environment file or the shell, without its value', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    const inShell = await server.rollback([], { env: { FLUVO_SECRETS_DIR: ENV_VALUE_MARKER } });
    expect(inShell.code).not.toBe(0);
    expect(inShell.output).toContain('FLUVO_SECRETS_DIR');
    expect(inShell.output).not.toContain(ENV_VALUE_MARKER);
    server.setServerEnv(`${envText(server.serverEnvValues)}FLUVO_ACME_DIR=${ENV_VALUE_MARKER}\n`);
    const inFile = await server.rollback();
    expect(inFile.code).not.toBe(0);
    expect(inFile.output).toContain('FLUVO_ACME_DIR');
    expect(inFile.output).not.toContain(ENV_VALUE_MARKER);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('refuses while another run holds the lock', async ({ server, w }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = w.snapshot();
    server.control('lock-busy');
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    w.expectUntouched(before);
  });

  it('shows no value from environment or secret files and no container output', async ({
    server,
    w,
  }) => {
    await twoReleases(w, 1);
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
  });
});
