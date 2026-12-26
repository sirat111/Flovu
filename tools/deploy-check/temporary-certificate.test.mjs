// temporary-certificate.sh: Wegwerf-Zertifikat für den ersten Start auf einem Server, auf den die Adresse noch nicht zeigt
// (ADR 0064 Nachtrag 2026-12-24, docs/betrieb-ernstfall.md Schritte 6 und 8).
//   deploy/server/temporary-certificate.sh create|remove   Umgebung wie deploy.sh
// Das Skript schreibt neben die Wege des Türstehers; deshalb läuft es hier aus einer Kopie der Aufstellung im Ordner des
// Wegwerf-„Servers“. openssl ist echt. Nachbau des Servers: fake-server.test-support.mjs. Dass der Türsteher damit
// antwortet und danach ein Zertifikat der Zertifikatsstelle holt, prüft stack.mjs gegen echtes Docker.
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect } from 'vitest';
import { throwawayCertificateYaml } from '../server-check/stack-plan.mjs';
import { it as base, SUITE } from './deploy-script.test-support.mjs';
import { envText, LEAK_MARKER, posix, release, ROOT } from './fake-server.test-support.mjs';
import { ALLOW } from './operator-allow-cases.test-support.mjs';

const FILES = ['throwaway-cert.pem', 'throwaway-certificate.yml', 'throwaway-key.pem'];
const SHIPPED = readdirSync(join(ROOT, 'deploy', 'server', 'proxy', 'dynamic')).sort();
// Git-Bash machte aus dem Namen `/CN=…` für openssl sonst einen Windows-Pfad; auf dem Server gibt es das nicht.
const ENV = { MSYS2_ARG_CONV_EXCL: '/CN=' };

const it = base.extend({
  cert: async ({ server }, use) => {
    const copy = join(server.dir, 'app');
    cpSync(join(ROOT, 'deploy', 'server'), copy, {
      recursive: true,
      filter: (path) => basename(path) !== 'secrets.example',
    });
    const dynamic = join(copy, 'proxy', 'dynamic');
    await use({
      run: (...args) => server.run(join(copy, 'temporary-certificate.sh'), args, { env: ENV }),
      removeWithin: (seconds) =>
        server.run(join(copy, 'temporary-certificate.sh'), ['remove'], {
          env: { ...ENV, FLOVU_DEPLOY_WAIT_SECONDS: String(seconds) },
        }),
      files: () => readdirSync(dynamic).sort(),
      read: (name) => readFileSync(join(dynamic, name), 'utf8'),
      mode: (name) => statSync(join(dynamic, name)).mode & 0o777,
      failingOpenssl: () =>
        writeFileSync(join(server.dir, 'bin', 'openssl'), '#!/usr/bin/env bash\nexit 1\n', {
          mode: 0o755,
        }),
    });
  },
});

describe('temporary-certificate.sh create', SUITE, () => {
  it('puts a self-signed certificate for both host names next to the routes, without docker', async ({
    server,
    cert,
    w,
  }) => {
    const result = await cert.run('create');
    expect(result.code, result.output).toBe(0);
    expect(cert.files()).toEqual([...SHIPPED, ...FILES].sort());
    const x509 = new X509Certificate(cert.read('throwaway-cert.pem'));
    for (const name of [
      server.serverEnvValues.FLOVU_PUBLIC_HOST,
      server.serverEnvValues.FLOVU_OPERATOR_HOST,
    ]) {
      expect(x509.checkHost(name, { subject: 'never' })).toBe(name);
    }
    expect(x509.checkHost('anderer.flovu.test')).toBeUndefined();
    expect(x509.issuer).toBe(x509.subject);
    // Kurz gültig: Es soll nie statt eines echten liegen bleiben.
    const days = (Date.parse(x509.validTo) - Date.parse(x509.validFrom)) / 86_400_000;
    expect(days).toBeGreaterThan(0);
    expect(days).toBeLessThanOrEqual(3);
    expect(x509.checkPrivateKey(createPrivateKey(cert.read('throwaway-key.pem')))).toBe(true);
    expect(cert.read('throwaway-certificate.yml')).toBe(throwawayCertificateYaml());
    expect(server.dockerCalls()).toEqual([]);
    w.expectLeakFree(result.output);
  });

  it.runIf(process.platform !== 'win32')(
    'leaves the files readable for the proxy, which runs as another user',
    async ({ cert }) => {
      expect((await cert.run('create')).code).toBe(0);
      for (const name of FILES) expect(cert.mode(name)).toBe(0o644);
    },
  );

  it('may be repeated and then replaces the certificate', async ({ cert }) => {
    expect((await cert.run('create')).code).toBe(0);
    const first = cert.read('throwaway-cert.pem');
    const again = await cert.run('create');
    expect(again.code, again.output).toBe(0);
    expect(cert.read('throwaway-cert.pem')).not.toBe(first);
    expect(cert.files()).toEqual([...SHIPPED, ...FILES].sort());
  });

  it('refuses once a release runs: there it would replace the real certificate', async ({
    server,
    cert,
  }) => {
    server.setRunningRelease('A');
    const result = await cert.run('create');
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: .*läuft schon eine Fassung/);
    expect(cert.files()).toEqual(SHIPPED);
  });

  it.for(
    ['FLOVU_PUBLIC_HOST', 'FLOVU_OPERATOR_HOST'].flatMap((field) =>
      [
        ['nothing', undefined],
        ['an empty value', ''],
        ['a second certificate name', 'a.flovu.test,DNS:fremd.flovu.test'],
        ['upper case', 'App.flovu.test'],
        ['an address', '192.0.2.10'],
        ['no dot', 'flovu'],
        ['a Windows line end', 'app.flovu.test\r'],
      ].map(([label, value]) => ({ field, label, value })),
    ),
  )(
    'refuses $field with $label, naming only the field',
    async ({ field, value }, { server, cert }) => {
      const { [field]: _dropped, ...others } = server.serverEnvValues;
      server.setServerEnv(envText(value === undefined ? others : { ...others, [field]: value }));
      const result = await cert.run('create');
      expect(result.code).not.toBe(0);
      expect(result.output).toMatch(new RegExp(`Abbruch: .*${field}`));
      if (value) expect(result.output).not.toContain(value.trim());
      expect(cert.files()).toEqual(SHIPPED);
    },
  );

  it('refuses a name that server.env carries twice', async ({ server, cert }) => {
    server.setServerEnv(`${envText(server.serverEnvValues)}FLOVU_PUBLIC_HOST=zweiter.flovu.test\n`);
    const result = await cert.run('create');
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: .*FLOVU_PUBLIC_HOST/);
    expect(cert.files()).toEqual(SHIPPED);
  });

  it('leaves nothing half behind when openssl fails', async ({ cert }) => {
    cert.failingOpenssl();
    const result = await cert.run('create');
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: .*openssl/);
    expect(cert.files()).toEqual(SHIPPED);
  });

  it('refuses while another run holds the lock', async ({ server, cert }) => {
    server.control('lock-busy');
    expect((await cert.run('create')).code).not.toBe(0);
    expect(cert.files()).toEqual(SHIPPED);
  });
});

describe('temporary-certificate.sh remove', SUITE, () => {
  const created = async (server, cert) => {
    expect((await cert.run('create')).code).toBe(0);
    server.setRunningRelease('A');
  };

  it('removes the files, recreates only the proxy and waits for the restaurant way through it', async ({
    server,
    cert,
    w,
  }) => {
    await created(server, cert);
    server.control('leak', `${LEAK_MARKER}\n`);
    const result = await cert.run('remove');
    expect(result.code, result.output).toBe(0);
    expect(cert.files()).toEqual(SHIPPED);
    const ups = w.of('up');
    expect(ups).toHaveLength(1);
    expect(ups[0].args).toMatch(/ --no-deps .*--force-recreate proxy$/);
    expect(ups[0].app).toBe(release('A').FLOVU_APP_IMAGE);
    const order = w.workSteps();
    expect(order.indexOf('config')).toBeLessThan(order.indexOf('up'));
    expect(order.at(-1)).toBe('health');
    for (const step of ['pull', 'backup', 'migrate', 'stop']) expect(order).not.toContain(step);
    expect(server.stateFile('release.env')).toBe(envText(release('A')));
    w.expectLeakFree(result.output);
  });

  // Der Türsteher liest den Ordner nur beim Start: Lägen die Dateien dann noch da, antwortete er weiter damit und
  // bestellte kein echtes Zertifikat.
  it('has removed the files before the proxy starts again', async ({ server, cert }) => {
    await created(server, cert);
    server.control('exit-up', '1');
    const result = await cert.run('remove');
    expect(result.code).not.toBe(0);
    expect(cert.files()).toEqual(SHIPPED);
    expect(result.output).not.toMatch(/Fertig/);
  });

  it('says what is missing when no certificate comes, and may be repeated', async ({
    server,
    cert,
    w,
  }) => {
    await created(server, cert);
    server.control('unhealthy', `${release('A').FLOVU_APP_IMAGE}\n`);
    const result = await cert.run('remove');
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: .*Adresse/);
    expect(result.output).toMatch(/noch einmal/);
    expect(result.output).toMatch(/fünf Fehlversuche/);
    expect(result.output).not.toMatch(/Fertig/);
    w.expectLeakFree(result.output);

    server.clearControl('unhealthy');
    server.resetCalls();
    const again = await cert.run('remove');
    expect(again.code, again.output).toBe(0);
    expect(w.of('up')).toHaveLength(1);
  });

  // Gleich nach dem Start nimmt der Türsteher kurz Verbindungen mit einem eigenen Ersatz-Zertifikat an und reicht sie
  // schon ans Programm durch. Eine Antwort allein beweist deshalb noch kein echtes Zertifikat.
  it('waits for a trusted certificate although the way through the proxy already answers', async ({
    server,
    cert,
    w,
  }) => {
    await created(server, cert);
    server.control('leak', `${LEAK_MARKER}\n`);
    server.control('untrusted-certificate', '1');
    const result = await cert.removeWithin(60);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toMatch(/Fertig: .*Zertifikat der Zertifikatsstelle/);
    expect(w.of('health')).toHaveLength(2);
    // Warten heißt abfragen: Jeder Neustart des Türstehers bestellte erneut bei der Zertifikatsstelle.
    expect(w.of('up')).toHaveLength(1);
    expect(w.workSteps().at(-1)).toBe('health');
    w.expectLeakFree(result.output);
  });

  it('fails after the time limit when the proxy only ever shows an untrusted certificate', async ({
    server,
    cert,
    w,
  }) => {
    await created(server, cert);
    server.control('leak', `${LEAK_MARKER}\n`);
    server.control('untrusted-certificate', 'always');
    const result = await cert.removeWithin(1);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Abbruch: Kein echtes Zertifikat: .*Adresse/);
    expect(result.output).toMatch(/fünf Fehlversuche/);
    expect(result.output).not.toMatch(/Fertig/);
    expect(w.of('up')).toHaveLength(1);
    w.expectLeakFree(result.output);
  });

  it('only deletes the files when no release runs yet', async ({ server, cert }) => {
    expect((await cert.run('create')).code).toBe(0);
    const result = await cert.run('remove');
    expect(result.code, result.output).toBe(0);
    expect(cert.files()).toEqual(SHIPPED);
    expect(server.dockerCalls()).toEqual([]);
  });

  it.for([
    {
      label: 'an invalid compose configuration',
      arrange: (server) => server.control('exit-config', '1'),
    },
    {
      label: 'an invalid allow list',
      arrange: (server) =>
        server.setServerEnv(envText({ ...server.serverEnvValues, [ALLOW]: '0.0.0.0/0' })),
    },
    {
      label: 'an allow list that compose reads differently',
      arrange: (server) => server.control('compose-allow', '192.0.2.0/24'),
    },
    { label: 'a busy lock', arrange: (server) => server.control('lock-busy') },
  ])('changes nothing with $label', async ({ arrange }, { server, cert, w }) => {
    await created(server, cert);
    arrange(server);
    const result = await cert.run('remove');
    expect(result.code).not.toBe(0);
    expect(w.steps()).not.toContain('up');
    expect(cert.files()).toEqual([...SHIPPED, ...FILES].sort());
  });
});

describe('temporary-certificate.sh usage', SUITE, () => {
  it.for([
    { label: 'no argument', args: [] },
    { label: 'an unknown argument', args: ['renew'] },
    { label: 'both at once', args: ['create', 'remove'] },
    { label: 'a switch', args: ['--help'] },
  ])('refuses $label without touching anything', async ({ args }, { server, cert }) => {
    const result = await cert.run(...args);
    expect(result.code).not.toBe(0);
    expect(result.output).toMatch(/Aufruf: temporary-certificate\.sh create\|remove/);
    expect(cert.files()).toEqual(SHIPPED);
    expect(server.dockerCalls()).toEqual([]);
  });

  it('ships as a file that the guide calls by its server path', () => {
    const path = join(ROOT, 'deploy', 'server', 'temporary-certificate.sh');
    expect(existsSync(path)).toBe(true);
    const guide = readFileSync(join(ROOT, 'docs', 'betrieb-ernstfall.md'), 'utf8');
    for (const verb of ['create', 'remove']) {
      expect(guide).toContain(`bash /srv/flovu/app/deploy/server/${basename(posix(path))} ${verb}`);
    }
    // Der alte Handgriff ist weg: Es gibt nur noch den geprüften Weg.
    expect(guide).not.toMatch(/openssl req/);
  });
});
