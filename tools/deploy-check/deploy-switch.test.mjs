// Umschalten zwischen zwei Fassungen: Zwischen „neue Container laufen“ und „in release.env und deploy.log eingetragen“
// kann ein Lauf abbrechen (Signal, volle Platte). Die Zustandsdateien passen dann noch zueinander, nennen aber die alte
// Fassung. Die Merkdatei release.switching liegt genau so lange im Zustandsordner; status.sh nennt dann keinen Stand.
// Eine volle Platte stellt ein Ordner nach, der dort liegt, wo das Skript eine Datei schreiben will.
import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { it, MIGRATED, SUITE, twoReleases } from './deploy-script.test-support.mjs';
import { release } from './fake-server.test-support.mjs';

const lines = (output) => output.split(/\r?\n/).filter((line) => line !== '');
const app = (tag) => release(tag).FLOVU_APP_IMAGE;
const block = (server, name) => mkdirSync(join(server.state, name));
const deployFails = async (server, tag) => {
  server.control('out-migrate', MIGRATED(0));
  const result = await server.deploy([server.releaseFile(tag)]);
  expect(result.code, result.output).not.toBe(0);
  expect(result.output).not.toMatch(/Fertig|^Stand:/m);
  return result;
};
const expectOpen = async (server, kind, tag) => {
  const result = await server.status();
  expect(result.code, result.output).toBe(1);
  expect(result.output).toMatch(/WARNUNG: .*läuft gerade oder brach ab.*nicht zurückrollen/);
  const images = release(tag);
  expect(lines(result.output).filter((line) => line.startsWith('Stand:'))).toEqual([
    expect.stringMatching(/^Stand: offen seit \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z: /),
  ]);
  expect(lines(result.output).at(-1)).toContain(
    `: ${kind} auf app=${images.FLOVU_APP_IMAGE} ops=${images.FLOVU_OPS_IMAGE} backup=${images.FLOVU_BACKUP_IMAGE}`,
  );
};
const expectSettled = async (server, stand) => {
  expect(server.exists('state/release.switching')).toBe(false);
  const result = await server.status();
  expect(result.code, result.output).toBe(0);
  expect(lines(result.output).at(-1)).toMatch(stand);
};

describe('a switch that did not finish', SUITE, () => {
  it('a deploy killed while it waits for the new release: status.sh names no release as running', async ({
    server,
    w,
  }) => {
    await w.deployOk('A');
    server.control('kill-on-health', 'TERM');
    const result = await deployFails(server, 'B');
    expect(server.runningApp()).toBe(app('B'));
    expect(result.output).toMatch(/WARNUNG: .*nicht abgeschlossen/);
    await expectOpen(server, 'Auslieferung', 'B');
  });

  it('the very first deploy killed: status.sh does not say that nothing was deployed', async ({
    server,
  }) => {
    server.control('kill-on-health', 'TERM');
    await deployFails(server, 'A');
    const result = await server.status();
    expect(result.output).not.toMatch(/Noch keine Auslieferung/);
    await expectOpen(server, 'Auslieferung', 'A');
  });

  it('a deploy that cannot write the release files says so, and status.sh too', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    block(server, 'release.previous.env.tmp');
    const result = await deployFails(server, 'C');
    expect(server.runningApp()).toBe(app('C'));
    expect(result.output).toMatch(/WARNUNG: .*nicht abgeschlossen/);
    await expectOpen(server, 'Auslieferung', 'C');
  });

  it('a rollback that cannot write the release files says so, and status.sh too', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    block(server, 'release.env.tmp');
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(server.runningApp()).toBe(app('A'));
    expect(result.output).toMatch(/WARNUNG: .*nicht abgeschlossen/);
    await expectOpen(server, 'Rückweg', 'A');
  });

  it('stays open when neither the new nor the old release gets healthy', async ({ server, w }) => {
    await w.deployOk('A');
    server.control('unhealthy', `${app('A')}\n${app('B')}\n`);
    await deployFails(server, 'B');
    await expectOpen(server, 'Auslieferung', 'B');
  });

  it('the same deploy once more settles it', async ({ server, w }) => {
    await w.deployOk('A');
    server.control('kill-on-health', 'TERM');
    await deployFails(server, 'B');
    server.clearControl('kill-on-health');
    await w.deployOk('B');
    await expectSettled(
      server,
      new RegExp(`^Stand: Auslieferung .*app=${app('B').replaceAll('.', '\\.')} `),
    );
  });
});

describe('a switch that finished', SUITE, () => {
  it('leaves nothing behind after a deploy, a rollback and a deploy that went back by itself', async ({
    server,
    w,
  }) => {
    await twoReleases(w);
    await expectSettled(server, /^Stand: Auslieferung /);
    expect((await server.rollback()).code).toBe(0);
    await expectSettled(server, /^Stand: Rückweg /);
    server.control('unhealthy', `${app('C')}\n`);
    await deployFails(server, 'C');
    expect(server.runningApp()).toBe(app('A'));
    await expectSettled(server, /^Stand: Rückweg /);
  });

  it('leaves nothing behind when the very first release is unhealthy and was stopped', async ({
    server,
  }) => {
    server.control('unhealthy', `${app('A')}\n`);
    await deployFails(server, 'A');
    await expectSettled(server, /^Gescheiterter Lauf/);
  });
});

describe('when the state folder cannot be written', SUITE, () => {
  it.for([
    { label: 'deploy.sh', run: (server) => server.deploy([server.releaseFile('C')]) },
    { label: 'rollback.sh', run: (server) => server.rollback() },
  ])('$label starts nothing and says why', async ({ run }, { server, w }) => {
    await twoReleases(w);
    server.control('out-migrate', MIGRATED(0));
    const before = w.snapshot();
    server.resetCalls();
    block(server, 'release.switching.tmp');
    const result = await run(server);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: .*nicht beschreibbar.*Platte voll/);
    expect(w.steps()).not.toContain('up');
    expect(server.runningApp()).toBe(app('B'));
    w.expectUntouched(before);
    await expectSettled(server, /^Stand: Auslieferung /);
  });

  // Der Ordner an der Stelle von deploy.log: Lesen überspringt ihn, Anfügen scheitert.
  const blockLog = (server) => {
    renameSync(join(server.state, 'deploy.log'), join(server.dir, 'deploy.log.aside'));
    block(server, 'deploy.log');
  };

  it('a failed rollback still brings the running release back', async ({ server, w }) => {
    await twoReleases(w);
    server.control('unhealthy', `${app('A')}\n`);
    blockLog(server);
    const result = await server.rollback();
    expect(result.code).not.toBe(0);
    expect(server.runningApp()).toBe(app('B'));
    expect(result.output).toMatch(/bisherige Fassung .* läuft wieder/);
    expect(result.output).toMatch(/WARNUNG: .*deploy\.log/);
  });

  it('a failed deploy still says how it ended', async ({ server, w }) => {
    await twoReleases(w);
    server.control('unhealthy', `${app('C')}\n`);
    blockLog(server);
    const result = await deployFails(server, 'C');
    expect(server.runningApp()).toBe(app('B'));
    expect(result.output).toMatch(/Abbruch: .*vorige Fassung .* läuft wieder/);
    expect(result.output).toMatch(/WARNUNG: .*deploy\.log/);
    expect(result.output).not.toContain(server.dir.replaceAll('\\', '/'));
  });
});
