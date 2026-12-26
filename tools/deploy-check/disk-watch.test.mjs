// Plattenwarnung des Servers, geprüft ohne Platte und ohne Netz: Das Skript läuft unter Bash mit falschen
// Programmen `df` und `curl` vorn im Suchpfad (fake-host.test-support.mjs). Jeder Test hat seinen eigenen
// Wegwerf-„Host“, deshalb laufen die Tests nebeneinander.
//
// Schnittstelle
//   deploy/server/host/disk-watch.sh [einstellungsdatei]   (Vorgabe /srv/flovu/secrets/disk-watch.env)
//   Einstellungen: FLOVU_DISK_WATCH_URL und FLOVU_DISK_WATCH_FAIL_URL (beide https, Pflicht),
//                  FLOVU_DISK_WATCH_MAX_PERCENT (Ganzzahl 1–99, Vorgabe 85).
//   Höchster Füllstand der echten Dateisysteme unter der Schwelle → Erfolgs-Adresse, ab der Schwelle →
//   Fehler-Adresse. Die Meldung trägt nur den Füllstand und die Schwelle (ADR 0060). Die Adressen stehen
//   nie in der Ausgabe und nie in der Befehlszeile von curl.
import { test as base, describe, expect } from 'vitest';
import {
  createHost,
  dfLine,
  DEVICE_MARKER,
  FAIL_MARKER,
  FAIL_URL,
  HOST_MARKER,
  MOUNT_MARKER,
  OK_MARKER,
  OK_URL,
  settingsText,
} from './fake-host.test-support.mjs';

const SUITE = { concurrent: true, timeout: 120_000 };
const URL_MARKERS = [OK_MARKER, FAIL_MARKER];

const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  host: async ({}, use) => {
    const host = createHost();
    await use(host);
    await host.cleanUp();
  },
});

// Genau ein Versand an genau eine Adresse; liefert ihn.
function onlyReport(host) {
  const calls = host.curlCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0].urls).toHaveLength(1);
  return calls[0];
}

function expectNoLeak(host, output) {
  for (const marker of URL_MARKERS) {
    expect(output).not.toContain(marker);
    for (const call of host.curlCalls()) expect(call.args.join(' ')).not.toContain(marker);
  }
}

describe('disk-watch.sh, report', SUITE, () => {
  it('reports to the success address while every file system is below the threshold', async ({
    host,
  }) => {
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    expect(onlyReport(host).urls[0]).toBe(OK_URL);
  });

  it('reports to the failure address when one file system reaches the threshold', async ({
    host,
  }) => {
    host.setDf(
      dfLine({ percent: '42%', mount: '/' }),
      dfLine({ percent: '91%' }),
      dfLine({ type: 'vfat', percent: '6%', mount: '/boot/efi' }),
    );
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
  });

  it('counts the threshold itself as full', async ({ host }) => {
    host.setDf(dfLine({ percent: '85%', mount: '/' }));
    await host.run();
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
  });

  it.for(['tmpfs', 'devtmpfs', 'overlay', 'squashfs', 'ramfs', 'efivarfs', 'iso9660'])(
    'ignores a full %s',
    async (type, { host }) => {
      host.setDf(dfLine({ percent: '42%', mount: '/' }), dfLine({ type, percent: '100%' }));
      const result = await host.run();
      expect(result.code, result.output).toBe(0);
      expect(onlyReport(host).urls[0]).toBe(OK_URL);
    },
  );

  it('ignores lines without a capacity', async ({ host }) => {
    host.setDf(dfLine({ percent: '42%', mount: '/' }), dfLine({ type: 'ext4', percent: '-' }));
    await host.run();
    expect(onlyReport(host).urls[0]).toBe(OK_URL);
  });

  it('sends only the highest fill level and the threshold, no paths, devices or host name', async ({
    host,
  }) => {
    host.setDf(dfLine({ percent: '42%', mount: '/' }), dfLine({ percent: '91%' }));
    await host.run();
    const { body } = onlyReport(host);
    expect(body.match(/\d+/g)?.sort()).toEqual(['85', '91']);
    expect(body).not.toMatch(/[/\\]/);
    for (const marker of [DEVICE_MARKER, MOUNT_MARKER, HOST_MARKER, 'ext4']) {
      expect(body).not.toContain(marker);
    }
  });

  it('uses a configured threshold', async ({ host }) => {
    host.setSettings(settingsText({ max: 40 }));
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    const { urls, body } = onlyReport(host);
    expect(urls[0]).toBe(FAIL_URL);
    expect(body.match(/\d+/g)?.sort()).toEqual(['40', '42']);
  });

  it('defaults to 85 when the threshold is empty', async ({ host }) => {
    host.setSettings(settingsText({ max: '' }));
    host.setDf(dfLine({ percent: '84%', mount: '/' }));
    await host.run();
    expect(onlyReport(host).urls[0]).toBe(OK_URL);
  });

  it('lets a later line override an earlier one, for a short test with a lowered threshold', async ({
    host,
  }) => {
    host.setSettings(`${settingsText({ max: 85 })}FLOVU_DISK_WATCH_MAX_PERCENT=1\n`);
    await host.run();
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
  });

  it('reads a settings file with Windows line endings and comments', async ({ host }) => {
    host.setSettings(settingsText({ max: 50 }).replaceAll('\n', '\r\n'));
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    expect(onlyReport(host).urls[0]).toBe(OK_URL);
  });

  it('keeps the addresses out of output and the curl command line', async ({ host }) => {
    host.setDf(dfLine({ percent: '91%' }));
    const result = await host.run();
    expect(result.output).not.toBe('');
    expectNoLeak(host, result.output);
    expect(onlyReport(host).stdin).not.toBe('');
  });

  it('limits time, retries and follows no redirect', async ({ host }) => {
    await host.run();
    const { args, stdin } = onlyReport(host);
    const options = `${args.join(' ')}\n${stdin}`;
    expect(options).toMatch(/(?<!retry-)max-time|(^|\s)-m\s/);
    // Sonst wartet curl vor der Wiederholung so lange, wie die Gegenseite mit Retry-After verlangt.
    expect(options).toMatch(/--retry-max-time[ =\n][1-9]/);
    expect(options).toMatch(/retry/);
    expect(options).not.toMatch(/location|(^|\s)-L(\s|$)/);
  });

  it('fails with a fixed line when the watcher is unreachable, without curl text', async ({
    host,
  }) => {
    host.control('exit-curl', '6');
    host.control('curl-noise', `curl: (6) Could not resolve host for ${OK_URL}\n`);
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).not.toContain('Could not resolve');
    expectNoLeak(host, result.output);
  });

  it('reports to the failure address and fails when df fails', async ({ host }) => {
    host.control('exit-df', '1');
    host.setDf();
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
    expectNoLeak(host, result.output);
  });

  // GNU df endet mit 1, wenn ein einzelner Einhängepunkt nicht lesbar ist, und listet die übrigen trotzdem.
  it('uses the lines df prints even when it ends with an error', async ({ host }) => {
    host.control('exit-df', '1');
    host.control('exit-df-inodes', '1');
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    expect(onlyReport(host).urls[0]).toBe(OK_URL);
  });

  it('reports to the failure address when df hangs', async ({ host }) => {
    host.control('df-hangs');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
    expectNoLeak(host, result.output);
  });

  it('reports to the failure address when the inodes reach the threshold', async ({ host }) => {
    host.setDfInodes(dfLine({ percent: '5%', mount: '/' }), dfLine({ percent: '93%' }));
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    const { urls, body } = onlyReport(host);
    expect(urls[0]).toBe(FAIL_URL);
    expect(body.match(/\d+/g)?.sort()).toEqual(['85', '93']);
    expect(body).toMatch(/inode/);
    expect(body).not.toContain(MOUNT_MARKER);
  });

  it('ignores inodes of skipped file systems and file systems without inode count', async ({
    host,
  }) => {
    host.setDfInodes(
      dfLine({ percent: '5%', mount: '/' }),
      dfLine({ type: 'tmpfs', percent: '100%', mount: '/run' }),
      dfLine({ type: 'btrfs', percent: '-' }),
    );
    await host.run();
    const { urls, body } = onlyReport(host);
    expect(urls[0]).toBe(OK_URL);
    expect(body.match(/\d+/g)?.sort()).toEqual(['42', '85']);
  });

  // Eine Platte voller Inodes sähe sonst „in Ordnung“ aus, nur weil der Inode-Lauf nichts lieferte.
  it('reports to the failure address when only the inode run hangs', async ({ host }) => {
    host.control('df-inodes-hangs');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
    expectNoLeak(host, result.output);
  });

  it('reports to the failure address when the inode run fails without a usable line', async ({
    host,
  }) => {
    host.control('exit-df-inodes', '1');
    host.setDfInodes();
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
  });

  it('uses blocks alone when every real file system lacks an inode count', async ({ host }) => {
    host.setDfInodes(
      dfLine({ type: 'btrfs', percent: '-', mount: '/' }),
      dfLine({ type: 'tmpfs', percent: '100%', mount: '/run' }),
    );
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    const { urls, body } = onlyReport(host);
    expect(urls[0]).toBe(OK_URL);
    expect(body).toMatch(/block/);
  });

  it.for(['301', '302', '404', '500', '000'])(
    'fails without leaking when the watcher answers %s',
    async (status, { host }) => {
      host.control('http-code', status);
      const result = await host.run();
      expect(result.code).not.toBe(0);
      expect(result.output).not.toBe('');
      expectNoLeak(host, result.output);
    },
  );

  // Der Wächter antwortet auch dann mit 200, wenn er den Ruf nicht zählt; nur der Text verrät es.
  it.for([
    ['a deleted entry', 'OK (not found)'],
    ['too many calls', 'OK (rate limited)'],
    ['a deleted entry with a line break', 'OK (not found)\n'],
    ['an empty answer', ''],
    ['some other page', '<html>\n<p>OK</p>\n</html>\n'],
    ['a second line below the confirmation', 'OK\nnicht gefunden\n'],
  ])('fails when the watcher answers 200 with %s', async ([, answer], { host }) => {
    host.control('answer', answer);
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/nicht gezählt/);
    expect(result.output).not.toMatch(/Platte in Ordnung/);
    expect(result.output).not.toMatch(/not found|rate limited|html/);
    expectNoLeak(host, result.output);
  });

  it('fails when the watcher answers 200 with a very long page', async ({ host }) => {
    host.control('answer', `OK${' '.repeat(5000)}x`);
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/PLATTENWARNUNG ABBRUCH/);
    expectNoLeak(host, result.output);
  });

  it('fails when the watcher does not count the warning about a full disk', async ({ host }) => {
    host.setDf(dfLine({ percent: '91%' }));
    host.control('answer', 'OK (not found)');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
    expect(result.output).toMatch(/91[\s\S]*nicht gezählt/);
    expectNoLeak(host, result.output);
  });

  it('fails when the watcher does not count the report about an unreadable fill level', async ({
    host,
  }) => {
    host.control('exit-df', '1');
    host.setDf();
    host.control('answer', 'OK (not found)');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/nicht lesbar[\s\S]*nicht gezählt/);
    expectNoLeak(host, result.output);
  });

  it.for(['OK', 'OK\n', 'OK\r\n'])('accepts the confirmation %j', async (answer, { host }) => {
    host.control('answer', answer);
    const result = await host.run();
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/Platte in Ordnung/);
  });

  it('blames the connection, not the entry, when the watcher is unreachable', async ({ host }) => {
    host.control('exit-curl', '6');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).not.toMatch(/nicht gezählt/);
  });

  // curl endet mit Fehler (Zeitgrenze, abgerissen), obwohl „OK“ und 200 schon da waren.
  it('fails when the answer breaks off after the confirmation', async ({ host }) => {
    host.control('exit-curl', '28');
    host.control('http-code', '200');
    host.control('answer', 'OK');
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).not.toMatch(/Platte in Ordnung/);
  });

  it('reports to the failure address when df lists no real file system', async ({ host }) => {
    host.setDf(dfLine({ type: 'tmpfs', percent: '1%', mount: '/run' }));
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(onlyReport(host).urls[0]).toBe(FAIL_URL);
  });
});

describe('disk-watch.sh, settings', SUITE, () => {
  async function expectRefused(host, output) {
    expect(host.curlCalls()).toEqual([]);
    expectNoLeak(host, output);
  }

  it('refuses without a settings file', async ({ host }) => {
    host.removeSettings();
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).not.toBe('');
    await expectRefused(host, result.output);
  });

  it('refuses a line without NAME=value, without repeating it', async ({ host }) => {
    host.setSettings(`${settingsText()}${OK_URL}\n`);
    const result = await host.run();
    expect(result.code).not.toBe(0);
    await expectRefused(host, result.output);
  });

  // Wie die Startsperre der Container (ADR 0063): alter und neuer Name, nie der Wert.
  it('refuses an old FLUVO_ name and names the new one', async ({ host }) => {
    host.setSettings(
      settingsText({ ok: undefined }).replace(
        '# Plattenwarnung (erfunden)',
        `FLUVO_DISK_WATCH_URL=${OK_URL}`,
      ),
    );
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/FLUVO_DISK_WATCH_URL[\s\S]*FLOVU_DISK_WATCH_URL/);
    await expectRefused(host, result.output);
  });

  it.for([
    ['only the success address', { fail: undefined }],
    ['only the failure address', { ok: undefined }],
    ['an empty failure address', { fail: '' }],
    ['http instead of https', { ok: `http://hc-ping.flovu.test/${OK_MARKER}` }],
    ['http for the failure address', { fail: `http://hc-ping.flovu.test/${FAIL_MARKER}/fail` }],
    ['a quote in an address', { ok: `https://hc-ping.flovu.test/${OK_MARKER}" -o x` }],
    ['a space in an address', { fail: `https://hc-ping.flovu.test/${FAIL_MARKER} x` }],
    // Eine Warnung sähe beim Wächter sonst aus wie Erfolg.
    ['the same address for success and failure', { fail: OK_URL }],
    // Ein Tippfehler im Namen fiele sonst still auf die Vorgabe zurück.
    ['an unknown name', { max: '70\nFLOVU_DISK_WATCH_MAX=70' }],
    ['a threshold of 0', { max: '0' }],
    ['a threshold of 100', { max: '100' }],
    ['a threshold with a percent sign', { max: '85%' }],
    ['a fractional threshold', { max: '8.5' }],
    ['a negative threshold', { max: '-5' }],
    ['a word as threshold', { max: 'achtzig' }],
  ])('refuses %s without sending or leaking', async ([, settings], { host }) => {
    host.setSettings(settingsText(settings));
    const result = await host.run();
    expect(result.code).not.toBe(0);
    expect(result.output).not.toBe('');
    await expectRefused(host, result.output);
  });
});
