// Alte Fassungen aufräumen: Nach einer erfolgreichen Auslieferung bleiben die laufende Fassung, die vorige (Rückweg) und
// eine davor; Images älterer Fassungen (Programm, Betreiber-Container, Sicherung) entfernt deploy.sh mit `docker image rm`,
// ohne Zwang. Die Reihenfolge kommt aus den erfolgreichen Zeilen in deploy.log (auch Rückwege), nie aus dem Alter der
// Images; ist sie nicht sicher lesbar, wird nichts gelöscht. Fremde Images (Datenbank, Türsteher) und Images, die ein
// Container benutzt, bleiben. Scheitert das Aufräumen, gilt die Auslieferung trotzdem, mit Warnung und Grund. Nach einer
// gescheiterten Auslieferung und beim Rückweg wird nichts gelöscht.
// Schnittstelle der Skripte und Nachbau des Servers: deploy-script.test-support.mjs, fake-server.test-support.mjs.
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect } from 'vitest';
import { it, MIGRATED, SUITE } from './deploy-script.test-support.mjs';
import { digest, envText, LEAK_MARKER, parseEnv, release } from './fake-server.test-support.mjs';

const imagesOf = (tag) => Object.values(release(tag));
// Fremde Images, wie `docker image ls` sie mit Digest nennt.
const FOREIGN = [
  `postgis/postgis@${digest('0')}`,
  `traefik@sha256:${'0a'.repeat(32)}`,
  `registry.flovu.test/fremd/werkzeug@sha256:${'0b'.repeat(32)}`,
];
const lines = (output) => output.split(/\r?\n/).filter((line) => line !== '');
const withoutWarnings = (output) => lines(output).filter((line) => !/ WARNUNG: /.test(line));

// Alle Images liegen auf dem Rechner, wie nach dem Holen.
const stocked = (server, tags = ['A', 'B', 'C', 'D', 'E']) =>
  server.setImages([...tags.flatMap(imagesOf), ...FOREIGN]);
const removed = (w) => w.of('rmi').map((call) => call.args.split(' ').at(-1));
const deployAll = async (w, tags) => {
  for (const tag of tags) await w.deployOk(tag);
};

describe('deploy.sh removes images of old releases', SUITE, () => {
  it('removes nothing while there are at most three releases', async ({ server, w }) => {
    stocked(server);
    await deployAll(w, ['A', 'B']);
    const result = await w.deployOk('C');
    expect(w.steps()).not.toContain('rmi');
    expect(server.images()).toHaveLength(5 * 3 + FOREIGN.length);
    expect(result.output).toMatch(/Aufräumen: keine alten Fassungen/);
  });

  it('keeps the running, the previous and one more release and removes the images of the older ones', async ({
    server,
    w,
  }) => {
    stocked(server);
    await deployAll(w, ['A', 'B', 'C']);
    server.resetCalls();
    const result = await w.deployOk('D');
    expect(result.output).not.toMatch(/WARNUNG/);
    expect(result.output).toMatch(/Fertig: app=/);
    expect(result.output).toMatch(/Aufräumen: 3 Image\(s\) alter Fassungen entfernt/);
    expect(removed(w).sort()).toEqual(imagesOf('A').sort());
    expect(server.images().sort()).toEqual(
      [...['B', 'C', 'D', 'E'].flatMap(imagesOf), ...FOREIGN].sort(),
    );
    for (const image of imagesOf('A')) expect(result.output).toContain(image);
    // Erst nach dem Start und dem Lebenszeichen.
    const order = w.workSteps();
    expect(order.indexOf('rmi')).toBeGreaterThan(order.lastIndexOf('health'));
    // Die State-Zeile bleibt die letzte.
    expect(lines(result.output).at(-1)).toMatch(
      /^Stand: Auslieferung .* app=registry\.flovu\.test\/fluvo\/app@sha256:4{64} /,
    );
  });

  it('never forces, never prunes and never names a foreign image', async ({ server, w }) => {
    stocked(server);
    await deployAll(w, ['A', 'B', 'C', 'D', 'E']);
    for (const call of server.dockerCalls()) {
      expect(call.args).not.toMatch(/\bprune\b/);
      for (const image of FOREIGN) expect(call.args).not.toContain(image);
    }
    expect(removed(w).sort()).toEqual([...imagesOf('A'), ...imagesOf('B')].sort());
    for (const call of w.of('rmi')) expect(call.args).not.toMatch(/(^| )(-f|--force)( |$)/);
    for (const image of FOREIGN) expect(server.images()).toContain(image);
  });

  it('does not ask Docker to remove an image that is already gone', async ({ server, w }) => {
    stocked(server);
    await deployAll(w, ['A', 'B', 'C', 'D']);
    server.resetCalls();
    const result = await w.deployOk('E');
    expect(removed(w).sort()).toEqual(imagesOf('B').sort());
    expect(result.output).not.toMatch(/WARNUNG/);
  });

  it('keeps an image that a kept release still uses', async ({ server, w }) => {
    stocked(server);
    // D nimmt die Sicherung von A unverändert mit.
    const shared = { ...release('D'), FLOVU_BACKUP_IMAGE: release('A').FLOVU_BACKUP_IMAGE };
    const file = server.writeRelease('release-shared.env', envText(shared));
    await deployAll(w, ['A', 'B', 'C']);
    server.resetCalls();
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([file]);
    expect(result.code, result.output).toBe(0);
    expect(removed(w).sort()).toEqual(
      [release('A').FLOVU_APP_IMAGE, release('A').FLOVU_OPS_IMAGE].sort(),
    );
    expect(server.images()).toContain(release('A').FLOVU_BACKUP_IMAGE);
  });

  it('counts a rollback as a run, so a release that came back is kept', async ({ server, w }) => {
    stocked(server);
    await deployAll(w, ['A', 'B']);
    expect((await server.rollback()).code).toBe(0);
    await deployAll(w, ['C']);
    server.resetCalls();
    await w.deployOk('D');
    // Reihenfolge der erfolgreichen Läufe: D, C, A (Rückweg), B — B ist die älteste.
    expect(removed(w).sort()).toEqual(imagesOf('B').sort());
    for (const image of imagesOf('A')) expect(server.images()).toContain(image);
  });

  it('removes the images of a failed run once it is older than the kept releases', async ({
    server,
    w,
  }) => {
    stocked(server);
    await w.deployOk('A');
    server.control('unhealthy', `${release('C').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(0));
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    await deployAll(w, ['B', 'D']);
    server.resetCalls();
    await w.deployOk('E');
    expect(removed(w).sort()).toEqual([...imagesOf('A'), ...imagesOf('C')].sort());
  });

  it('keeps the images of a failed run that is newer than the oldest kept release', async ({
    server,
    w,
  }) => {
    stocked(server);
    await deployAll(w, ['A', 'B']);
    server.control('unhealthy', `${release('C').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(0));
    expect((await server.deploy([server.releaseFile('C')])).code).not.toBe(0);
    await w.deployOk('D');
    server.resetCalls();
    await w.deployOk('E');
    expect(removed(w).sort()).toEqual(imagesOf('A').sort());
    for (const image of imagesOf('C')) expect(server.images()).toContain(image);
  });

  it.for([
    { label: 'by its image id', line: `${digest('a')} other/name@${digest('a')}` },
    {
      label: 'by the name it was started with',
      line: `sha256:${'5e'.repeat(32)} ${release('A').FLOVU_APP_IMAGE}`,
    },
  ])(
    'leaves an image alone that a container still uses ($label)',
    async ({ line }, { server, w }) => {
      stocked(server);
      await deployAll(w, ['A', 'B', 'C']);
      server.control('in-use', `${line}\n`);
      server.resetCalls();
      const result = await w.deployOk('D');
      expect(removed(w)).not.toContain(release('A').FLOVU_APP_IMAGE);
      expect(removed(w).sort()).toEqual(
        [release('A').FLOVU_OPS_IMAGE, release('A').FLOVU_BACKUP_IMAGE].sort(),
      );
      expect(server.images()).toContain(release('A').FLOVU_APP_IMAGE);
      expect(result.output).toMatch(/Container/);
    },
  );
});

describe('deploy.sh deletes nothing when it should not', SUITE, () => {
  const fourReleases = async (server, w) => {
    stocked(server);
    await deployAll(w, ['A', 'B', 'C', 'D']);
    // A ist schon aufgeräumt; ohne Regel wäre B das nächste.
    for (const image of imagesOf('A')) expect(server.images()).not.toContain(image);
    server.resetCalls();
  };

  it('after a failed deploy', async ({ server, w }) => {
    await fourReleases(server, w);
    const before = server.images();
    server.control('unhealthy', `${release('E').FLOVU_APP_IMAGE}\n`);
    server.control('out-migrate', MIGRATED(0));
    const result = await server.deploy([server.releaseFile('E')]);
    expect(result.code).not.toBe(0);
    for (const step of ['rmi', 'images']) expect(w.steps()).not.toContain(step);
    expect(server.images()).toEqual(before);
  });

  it('on a rollback', async ({ server, w }) => {
    await fourReleases(server, w);
    const before = server.images();
    const result = await server.rollback();
    expect(result.code, result.output).toBe(0);
    for (const step of ['rmi', 'images']) expect(w.steps()).not.toContain(step);
    expect(server.images()).toEqual(before);
  });

  it.for([
    { label: 'a line of unknown form', append: 'kaputt\n' },
    {
      label: 'a line with an image without digest',
      append: `2026-12-24T10:00:00Z deploy ok app=fluvo/app:latest ops=x backup=y migrations=0\n`,
    },
    // Docker nähme den Namen sonst für einen Schalter.
    {
      label: 'an image name that starts with a dash',
      append: `2026-12-24T10:00:00Z deploy ok app=-f/app@${digest('7')} ops=-f/ops@${digest('7')} backup=-f/backup@${digest('7')} migrations=0\n`,
    },
  ])(
    'when deploy.log has $label: warns with the reason, deletes nothing, the deploy still counts',
    async ({ append }, { server, w }) => {
      await fourReleases(server, w);
      appendFileSync(join(server.state, 'deploy.log'), append);
      const before = server.images();
      const result = await w.deployOk('E');
      expect(result.output).toMatch(/WARNUNG: Aufräumen .*deploy\.log/);
      expect(result.output).toMatch(/nichts gelöscht/);
      expect(result.output).toMatch(/Fertig mit Warnung: app=/);
      expect(w.steps()).not.toContain('rmi');
      expect(server.images()).toEqual(before);
      expect(parseEnv(server.stateFile('release.env'))).toEqual(release('E'));
      expect(withoutWarnings(result.output).at(-1)).toMatch(/^Stand: Auslieferung /);
    },
  );

  it('when deploy.log does not agree with the release files', async ({ server, w }) => {
    await fourReleases(server, w);
    // Von Hand umgestellt: Die vorige Fassung nach der nächsten Auslieferung wird A, die deploy.log nicht unter den
    // drei jüngsten kennt.
    writeFileSync(join(server.state, 'release.env'), envText(release('A')));
    const before = server.images();
    const result = await w.deployOk('E');
    expect(result.output).toMatch(/WARNUNG: Aufräumen .*deploy\.log/);
    expect(result.output).toMatch(/nichts gelöscht/);
    expect(w.steps()).not.toContain('rmi');
    expect(server.images()).toEqual(before);
  });

  it.for([
    { label: 'list the images', control: 'exit-images' },
    { label: 'list the containers', control: 'exit-containers' },
    { label: 'inspect the containers', control: 'exit-inspect', inUse: true },
  ])(
    'when Docker cannot $label: warns, deletes nothing, the deploy still counts',
    async ({ control, inUse }, { server, w }) => {
      await fourReleases(server, w);
      if (inUse) server.control('in-use', `${digest('0')} postgis/postgis@${digest('0')}\n`);
      server.control(control, '1');
      server.control('leak', `${LEAK_MARKER}\n`);
      const result = await w.deployOk('E');
      expect(result.output).toMatch(/WARNUNG: Aufräumen /);
      expect(result.output).toMatch(/Fertig mit Warnung: app=/);
      expect(w.steps()).not.toContain('rmi');
      expect(parseEnv(server.stateFile('release.env'))).toEqual(release('E'));
      w.expectLeakFree(result.output);
    },
  );

  it('when Docker refuses one image: removes the others, warns with the image and the reason, the deploy still counts', async ({
    server,
    w,
  }) => {
    await fourReleases(server, w);
    server.control('rmi-fails', `${release('B').FLOVU_OPS_IMAGE}\n`);
    server.control('leak', `${LEAK_MARKER}\n`);
    const result = await w.deployOk('E');
    expect(result.code).toBe(0);
    expect(result.output).toMatch(
      new RegExp(
        `WARNUNG: Aufräumen: ${release('B').FLOVU_OPS_IMAGE.replace(/[.]/g, '\\.')} nicht entfernt \\(.*Container`,
      ),
    );
    expect(removed(w).sort()).toEqual(imagesOf('B').sort());
    expect(server.images()).toContain(release('B').FLOVU_OPS_IMAGE);
    expect(server.images()).not.toContain(release('B').FLOVU_APP_IMAGE);
    expect(result.output).toMatch(/Fertig mit Warnung: app=.*Aufräumen prüfen/);
    expect(withoutWarnings(result.output).at(-1)).toMatch(/^Stand: Auslieferung /);
    w.expectLeakFree(result.output);
  });
});
