// Was deploy.sh ausgibt und wie es die Startprobe des Betreiber-Zugangs liest.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { describe, expect } from 'vitest';
import { ALLOW_STATUS, it, MIGRATED, SUITE, withAllow } from './deploy-script.test-support.mjs';
import {
  ENV_VALUE_MARKER,
  LEAK_MARKER,
  operatorDbUnreachable,
  parseEnv,
  release,
  SECRET_MARKER,
} from './fake-server.test-support.mjs';
import { ALLOW_ADDRESS } from './operator-allow-cases.test-support.mjs';

describe('deploy.sh output', SUITE, () => {
  const leaking = (server) =>
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);

  it('shows no value from environment or secret files and no container output on success', async ({
    server,
    w,
  }) => {
    leaking(server);
    server.control('out-migrate', `connect ${LEAK_MARKER}\n${MIGRATED(4)}`);
    server.control('out-backup', `{"event":"run_succeeded","detail":"${LEAK_MARKER}"}\n`);
    const result = await server.deploy([server.releaseFile('A')]);
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
    expect(result.output).toMatch(/\b4 Migration/);
    expect(w.lastLog()).toContain('migrations=4');
  });

  // Fängt einen vertippten Feldnamen auf und erinnert an einen vergessenen Notweg; nie die Einträge selbst.
  it.for(ALLOW_STATUS)(
    'tells in the end that the operator allow list is $label',
    async ({ line, status }, { server, w }) => {
      withAllow(server, line);
      const result = await w.deployOk('A');
      expect(result.output).toMatch(status);
      expect(result.output).not.toContain(ALLOW_ADDRESS);
      expect(result.output).not.toContain('2001:db8');
    },
  );

  it('tells the state of the operator allow list when it ends with a warning, too', async ({
    server,
    w,
  }) => {
    server.control('out-logs', operatorDbUnreachable('28P01'));
    const result = await w.deployOk('A');
    expect(result.output).toMatch(/Fertig mit Warnung/);
    expect(result.output).toMatch(ALLOW_STATUS[0].status);
  });

  it.for(['pull', 'backup', 'migrate'])(
    'shows none of it when %s fails',
    async (failing, { server, w }) => {
      leaking(server);
      server.control(`exit-${failing}`, '1');
      const result = await server.deploy([server.releaseFile('A')]);
      expect(result.code).not.toBe(0);
      w.expectLeakFree(result.output);
      w.expectLeakFree(w.stateText());
    },
  );

  it('shows none of it when it falls back to the previous release', async ({ server, w }) => {
    await w.deployOk('A');
    leaking(server);
    server.control('unhealthy', `${release('B').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(1));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code).not.toBe(0);
    w.expectLeakFree(result.output);
    w.expectLeakFree(w.stateText());
  });
});

// Die Startprobe des Betreiber-Zugangs (apps/api/src/operator/db-probe.ts) verweigert den Start nicht, denn die
// Restaurants brauchen diesen Zugang nicht. deploy.sh liest ihre Zeile nach dem Start aus dem Protokoll des Programms:
// Lehnt die Datenbank den Zugang ab oder fehlt die Zeile, warnt es laut, behält aber die neue Fassung.
describe('deploy.sh reads the start probe of the operator database', SUITE, () => {
  it('reads the log of the program after it answers through the proxy', async ({ w }) => {
    await w.deployOk('A');
    const order = w.workSteps();
    expect(order).toContain('logs');
    expect(order.indexOf('logs')).toBeGreaterThan(order.lastIndexOf('health'));
    for (const call of w.of('logs')) expect(call.args).toMatch(/\bapp\b/);
  });

  it('says that the database accepts the operator role, then done', async ({ w }) => {
    const result = await w.deployOk('A');
    expect(result.output).toMatch(/Betreiber-Zugang.*angenommen/);
    expect(result.output).not.toMatch(/WARNUNG/);
    expect(result.output).toMatch(/Fertig: app=/);
  });

  it.for([
    { label: 'a wrong password', sqlstate: '28P01', shown: /SQLSTATE 28P01/ },
    { label: 'a role refused by pg_hba', sqlstate: '28000', shown: /SQLSTATE 28000/ },
    { label: 'a database that does not answer', sqlstate: null, shown: /antwortete nicht/ },
  ])(
    'warns loudly about $label, keeps the new release and does not say plainly done',
    async ({ sqlstate, shown }, { server, w }) => {
      await w.deployOk('A');
      server.control('out-logs', `connect ${LEAK_MARKER}\n${operatorDbUnreachable(sqlstate)}`);
      server.control('out-migrate', MIGRATED(0));
      server.resetCalls();
      const result = await server.deploy([server.releaseFile('B')]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toMatch(/WARNUNG: .*Betreiber/);
      expect(result.output).toMatch(shown);
      expect(result.output).not.toMatch(/Fertig: app=/);
      expect(result.output).toMatch(/Fertig mit Warnung/);
      // Kein Rückroll: Die neue Fassung läuft und ist eingetragen.
      expect(server.runningApp()).toBe(release('B').FLOVU_APP_IMAGE);
      expect(parseEnv(server.stateFile('release.env'))).toEqual(release('B'));
      expect(w.lastLog()).toMatch(/\bdeploy ok\b/);
      expect(w.workSteps().filter((step) => step === 'up')).toHaveLength(1);
      w.expectLeakFree(result.output);
    },
  );

  it('warns loudly when the start probe left no line in the log', async ({ server, w }) => {
    server.control('out-logs', `{"level":30,"msg":"Server listening"}\n`);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('A')]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/WARNUNG: .*Betreiber/);
    expect(result.output).not.toMatch(/Fertig: app=/);
    expect(result.output).toMatch(/Fertig mit Warnung/);
    expect(server.runningApp()).toBe(release('A').FLOVU_APP_IMAGE);
  });

  it('goes by the last probe line when the program started more than once', async ({
    server,
    w,
  }) => {
    server.control(
      'out-logs',
      `${operatorDbUnreachable('28P01')}{"level":30,"event":"server.operator_db_reachable"}\n`,
    );
    const result = await w.deployOk('A');
    expect(result.output).not.toMatch(/WARNUNG/);
    expect(result.output).toMatch(/Fertig: app=/);
  });
});
