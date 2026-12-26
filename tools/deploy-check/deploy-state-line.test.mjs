// Welche Fassung läuft und seit wann: deploy.sh und rollback.sh enden nach Erfolg mit genau einer Zeile
// `Stand: <Auslieferung|Rückweg> <UTC-Zeit> app=… ops=… backup=…`, Zeit und Images genau wie in der Zeile, die sie in
// deploy.log schreiben. status.sh zeigt denselben Stand jederzeit, nur lesend.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { it, MIGRATED, SUITE, twoReleases } from './deploy-script.test-support.mjs';
import {
  envText,
  ENV_VALUE_MARKER,
  LEAK_MARKER,
  operatorDbUnreachable,
  release,
  SECRET_MARKER,
} from './fake-server.test-support.mjs';

const lines = (output) => output.split(/\r?\n/).filter((line) => line !== '');
const stateLines = (output) => lines(output).filter((line) => line.startsWith('Stand:'));
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const timeOf = (logLine) => logLine.split(' ')[0];
const stateLine = (kind, time, tag) => {
  const images = release(tag);
  return `Stand: ${kind} ${time} app=${images.FLOVU_APP_IMAGE} ops=${images.FLOVU_OPS_IMAGE} backup=${images.FLOVU_BACKUP_IMAGE}`;
};
// Eine Warnung darf an jeder Stelle stehen; die Reihenfolge zählt unter den übrigen Zeilen.
const withoutWarnings = (output) => lines(output).filter((line) => !/ WARNUNG: /.test(line));

describe('deploy.sh and rollback.sh end with the state line', SUITE, () => {
  it('a deploy ends with one line: Auslieferung, the time of its line in deploy.log and the three images', async ({
    w,
  }) => {
    const result = await w.deployOk('A');
    const time = timeOf(w.lastLog());
    expect(time).toMatch(TIME);
    expect(stateLines(result.output)).toEqual([stateLine('Auslieferung', time, 'A')]);
    expect(lines(result.output).at(-1)).toBe(stateLine('Auslieferung', time, 'A'));
  });

  it('names the new release after a second deploy, not the previous one', async ({ w }) => {
    await w.deployOk('A');
    const result = await w.deployOk('B', 2);
    expect(stateLines(result.output)).toEqual([
      stateLine('Auslieferung', timeOf(w.lastLog()), 'B'),
    ]);
  });

  it('ends with the state line also when it ends with a warning', async ({ server, w }) => {
    server.control('out-logs', operatorDbUnreachable('28P01'));
    const result = await w.deployOk('A');
    expect(result.output).toMatch(/Fertig mit Warnung/);
    expect(stateLines(result.output)).toHaveLength(1);
    expect(withoutWarnings(result.output).at(-1)).toBe(
      stateLine('Auslieferung', timeOf(w.lastLog()), 'A'),
    );
  });

  it('a rollback ends with one line: Rückweg, the time of its line in deploy.log and the release it went back to', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    const time = timeOf(w.lastLog());
    expect(w.lastLog()).toMatch(/ rollback ok /);
    expect(stateLines(result.output)).toEqual([stateLine('Rückweg', time, 'A')]);
    expect(withoutWarnings(result.output).at(-1)).toBe(stateLine('Rückweg', time, 'A'));
  });

  it.for([
    {
      label: 'the new release is not healthy',
      arrange: (s) => s.control('unhealthy', `${release('B').FLOVU_APP_IMAGE}\n`),
    },
    { label: 'the backup fails', arrange: (s) => s.control('exit-backup', '1') },
    { label: 'the migration fails', arrange: (s) => s.control('exit-migrate', '1') },
    {
      label: 'it is refused before any step',
      arrange: (s) => s.control('swaps', 'Filename\tType\n/swapfile\tfile\n'),
    },
  ])('prints no state line when $label', async ({ arrange }, { server, w }) => {
    // Gegenprobe: Der Lauf davor endete mit ihr.
    expect(stateLines((await w.deployOk('A')).output)).toHaveLength(1);
    arrange(server);
    server.control('out-migrate', MIGRATED(1));
    const result = await server.deploy([server.releaseFile('B')]);
    expect(result.code).not.toBe(0);
    expect(stateLines(result.output)).toEqual([]);
  });

  it('prints no state line when the rollback fails', async ({ server, w }) => {
    await w.deployOk('A');
    expect(stateLines((await w.deployOk('B')).output)).toHaveLength(1);
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(stateLines(result.output)).toEqual([]);
  });
});

describe('status.sh', SUITE, () => {
  const stateFiles = (server) =>
    Object.fromEntries(
      readdirSync(server.state).map((name) => [
        name,
        readFileSync(join(server.state, name), 'utf8'),
      ]),
    );

  it('says plainly that nothing has been deployed yet', async ({ server }) => {
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/Noch keine Auslieferung/);
    expect(stateLines(result.output)).toEqual([]);
  });

  it('shows release.env, the previous release and the last successful line, and ends with the same state line as the deploy', async ({
    server,
    w,
  }) => {
    await w.deployOk('A');
    const deployed = await w.deployOk('B', 3);
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(
      new RegExp(`release\\.env.*app=${release('B').FLOVU_APP_IMAGE.replace(/[.]/g, '\\.')}`),
    );
    expect(result.output).toMatch(
      new RegExp(
        `release\\.previous\\.env.*app=${release('A').FLOVU_APP_IMAGE.replace(/[.]/g, '\\.')}`,
      ),
    );
    expect(result.output).toContain(w.lastLog());
    expect(lines(result.output).at(-1)).toBe(stateLines(deployed.output)[0]);
  });

  it('shows Rückweg after a rollback', async ({ server, w }) => {
    await twoReleases(w);
    const back = await server.rollback();
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    expect(lines(result.output).at(-1)).toBe(stateLines(back.output)[0]);
    expect(lines(result.output).at(-1)).toMatch(/^Stand: Rückweg /);
  });

  it('names a failed run after the last successful one and still shows the running release', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    const okLine = w.lastLog();
    server.control('unhealthy', `${release('C').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(0));
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/gescheitert/);
    expect(result.output).toContain(w.lastLog());
    expect(lines(result.output).at(-1)).toBe(stateLine('Auslieferung', timeOf(okLine), 'B'));
  });

  it('warns and ends with an error when release.env and deploy.log disagree', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    writeFileSync(join(server.state, 'release.env'), envText(release('C')));
    const result = await server.status();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/WARNUNG: .*release\.env.*deploy\.log/);
  });

  it('warns when there is a release.env but no successful line', async ({ server }) => {
    server.setRunningRelease('A');
    const result = await server.status();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/WARNUNG: /);
    expect(result.output).not.toMatch(/Noch keine Auslieferung/);
  });

  it('changes nothing in the state folder and asks Docker nothing', async ({ server, w }) => {
    await twoReleases(w);
    server.resetCalls();
    const before = stateFiles(server);
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    expect(stateFiles(server)).toEqual(before);
    expect(server.calls()).toEqual([]);
  });

  it('does not create the lock or any file on a server without a deploy', async ({ server }) => {
    await server.status();
    expect(readdirSync(server.state)).toEqual([]);
  });

  it('refuses without the state folder and names the setting', async ({ server }) => {
    const result = await server.status([], { unset: ['FLOVU_DEPLOY_STATE_DIR'] });
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/FLOVU_DEPLOY_STATE_DIR/);
  });

  it('takes no arguments', async ({ server }) => {
    const result = await server.status(['--egal']);
    expect(result.code).not.toBe(0);
  });

  it('shows no value from server.env or the secret files and no path', async ({ server, w }) => {
    server.control('leak', `password=${LEAK_MARKER} ${SECRET_MARKER} ${ENV_VALUE_MARKER}\n`);
    await twoReleases(w);
    const result = await server.status();
    expect(result.code, result.output).toBe(0);
    w.expectLeakFree(result.output);
    expect(result.output).not.toContain(server.dir.replaceAll('\\', '/'));
    expect(result.output).not.toContain(server.dir);
  });
});
