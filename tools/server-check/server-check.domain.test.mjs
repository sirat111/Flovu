import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deployFiles, domainBindingFindings, hostNameFindings } from './server-check.mjs';
import { expectOnly, naming } from './findings.test-support.mjs';

// Bindung des Türstehers an die Domain: Test- und Produktions-Adresse liegen unter derselben Domain und
// unterscheiden sich nur im Rechnernamen. Der Name steht nie in einer Datei, sondern kommt als
// FLOVU_PUBLIC_HOST aus der Server-Umgebung. Jeder Weg des Türstehers verlangt diesen Namen (Host-Regel);
// die HTTPS-Wege holen ihr Zertifikat bei der Zertifikatsstelle und laufen mit TLS ab 1.2 und strenger SNI.
// Namen unter `.test` sind erfunden.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = 'Host(`{{ env "FLOVU_PUBLIC_HOST" }}`)';

function routes({ appRule = `${HOST} && PathPrefix(\`/\`)`, appTls, pagesRule } = {}) {
  return [
    'http:',
    '  routers:',
    '    plaintext-pages:',
    '      entryPoints: [web]',
    `      rule: '${pagesRule ?? `${HOST} && PathPrefix(\`/\`)`}'`,
    '      service: noop@internal',
    '    printer:',
    '      entryPoints: [websecure]',
    `      rule: '${HOST} && PathPrefix(\`/api/cloudprnt/\`)'`,
    '      service: fluvo',
    '      tls:',
    '        certResolver: letsencrypt',
    '    app:',
    '      entryPoints: [websecure]',
    `      rule: '${appRule}'`,
    '      service: fluvo',
    ...(appTls ?? ['      tls:', '        certResolver: letsencrypt']),
    '',
  ].join('\n');
}

function tlsOptions({ name = 'default', minVersion = 'VersionTLS12', sniStrict = 'true' } = {}) {
  return [
    'tls:',
    '  options:',
    `    ${name}:`,
    ...(minVersion === null ? [] : [`      minVersion: ${minVersion}`]),
    ...(sniStrict === null ? [] : [`      sniStrict: ${sniStrict}`]),
    '',
  ].join('\n');
}

const files = (routeText = routes(), optionsText = tlsOptions()) => ({
  'deploy/server/proxy/dynamic/routes.yml': routeText,
  'deploy/server/proxy/dynamic/tls.yml': optionsText,
});

describe('domainBindingFindings', () => {
  it('ergibt keinen Befund für Host-Regeln aus der Einstellung, Zertifikatsstelle und strenges TLS', () => {
    expect(domainBindingFindings(files())).toEqual([]);
  });

  it('nimmt Wege und TLS-Einstellungen auch aus einer Datei und TLS 1.3 an', () => {
    const one = { 'deploy/server/proxy/dynamic/fluvo.yml': `${routes()}${tlsOptions({ minVersion: 'VersionTLS13' })}` };
    expect(domainBindingFindings(one)).toEqual([]);
  });

  it('nimmt eine benannte TLS-Einstellung an, auf die jeder HTTPS-Weg verweist', () => {
    const appTls = ['      tls:', '        certResolver: letsencrypt', '        options: strict'];
    const withPrinter = routes({ appTls }).replace(
      '        certResolver: letsencrypt\n    app:',
      '        certResolver: letsencrypt\n        options: strict\n    app:',
    );
    expect(domainBindingFindings(files(withPrinter, tlsOptions({ name: 'strict' })))).toEqual([]);
  });

  it('meldet einen Weg ohne Host-Regel', () => {
    expectOnly(
      domainBindingFindings(files(routes({ appRule: 'PathPrefix(`/`)' }))),
      '\\bapp\\b',
      'Host',
    );
    expectOnly(
      domainBindingFindings(files(routes({ pagesRule: 'PathPrefix(`/`)' }))),
      'plaintext-pages',
      'Host',
    );
  });

  it('meldet eine Host-Regel mit fest eingetragenem Namen', () => {
    expectOnly(
      domainBindingFindings(files(routes({ appRule: 'Host(`test.flovu.test`) && PathPrefix(`/`)' }))),
      '\\bapp\\b',
      'Host|FLOVU_PUBLIC_HOST',
    );
  });

  it('meldet einen HTTPS-Weg ohne Zertifikatsstelle', () => {
    expectOnly(
      domainBindingFindings(files(routes({ appTls: ['      tls: {}'] }))),
      '\\bapp\\b',
      'certResolver',
    );
    expectOnly(
      domainBindingFindings(files(routes({ appTls: ['      tls:', '        certResolver: other'] }))),
      '\\bapp\\b',
      'certResolver',
    );
    expectOnly(domainBindingFindings(files(routes({ appTls: [] }))), '\\bapp\\b', 'certResolver|tls');
  });

  it.each([
    ['ohne Mindestfassung', { minVersion: null }, 'minVersion'],
    ['mit TLS 1.0', { minVersion: 'VersionTLS10' }, 'minVersion'],
    ['mit TLS 1.1', { minVersion: 'VersionTLS11' }, 'minVersion'],
    ['ohne strenge SNI', { sniStrict: null }, 'sniStrict'],
    ['mit sniStrict: false', { sniStrict: 'false' }, 'sniStrict'],
  ])('meldet TLS-Einstellungen %s', (_label, options, term) => {
    expectOnly(domainBindingFindings(files(routes(), tlsOptions(options))), term);
  });

  it('meldet eine benannte TLS-Einstellung, auf die ein HTTPS-Weg nicht verweist', () => {
    // Ohne Verweis gilt für den Weg die Vorgabe von Traefik, nicht die strenge Einstellung.
    expect(domainBindingFindings(files(routes(), tlsOptions({ name: 'strict' })))).toEqual(
      expect.arrayContaining([naming('\\bapp\\b', 'options|minVersion|sniStrict')]),
    );
  });
});

describe('hostNameFindings', () => {
  it('ergibt keinen Befund für den Namen aus der Einstellung', () => {
    expect(
      hostNameFindings({
        'deploy/server/proxy/dynamic/routes.yml': routes(),
        'deploy/server/compose.yml':
          'services:\n  app:\n    environment:\n      FLOVU_PUBLIC_HOST: ${FLOVU_PUBLIC_HOST:?FLOVU_PUBLIC_HOST fehlt}\n',
      }),
    ).toEqual([]);
  });

  it.each([
    ['eine Host-Regel', 'deploy/server/proxy/dynamic/routes.yml', "rule: 'Host(`test.flovu.test`)'"],
    ['eine SNI-Regel', 'deploy/server/proxy/dynamic/tcp.yml', "rule: 'HostSNI(`test.flovu.test`)'"],
    [
      'eine Zertifikats-Domain',
      'deploy/server/proxy/dynamic/routes.yml',
      'tls:\n  domains:\n    - main: test.flovu.test\n',
    ],
    [
      'den Rechnernamen in Compose',
      'deploy/server/compose.yml',
      'services:\n  app:\n    environment:\n      FLOVU_PUBLIC_HOST: test.flovu.test\n',
    ],
  ])('meldet einen fest eingetragenen Namen in %s', (_label, path, text) => {
    expectOnly(hostNameFindings({ [path]: text }), path.replaceAll('.', '\\.'));
  });
});

// Die dynamischen Dateien, die der Türsteher des Servers lädt: der Ordner, den compose.yml nach
// /etc/traefik/dynamic einbindet.
function serverDynamicFiles() {
  const compose = readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8');
  const source = /source:\s*(\S+)\s*\n\s*target:\s*\/etc\/traefik\/dynamic\s*$/m.exec(compose)?.[1];
  if (source === undefined) throw new Error('compose.yml bindet keinen Ordner nach /etc/traefik/dynamic');
  const dir = resolve(ROOT, 'deploy', 'server', source);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('Ordner fehlt');
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => /\.ya?ml$/.test(name))
      .map((name) => [
        `${dir.slice(ROOT.length).replaceAll('\\', '/').replace(/^\//, '')}/${name}`,
        readFileSync(join(dir, name), 'utf8'),
      ]),
  );
}

describe('Bindung an die Domain in den Dateien des Repos', () => {
  it('jeder Weg des Server-Türstehers verlangt den Namen aus der Einstellung, mit Zertifikat und strengem TLS', () => {
    expect(domainBindingFindings(serverDynamicFiles())).toEqual([]);
  });

  it('kein fest eingetragener Rechnername in deploy/', () => {
    expect(hostNameFindings(deployFiles(ROOT))).toEqual([]);
  });

  it('Compose reicht FLOVU_PUBLIC_HOST aus der Server-Umgebung an Türsteher und Programm', () => {
    const compose = readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8');
    const passed = compose.match(/^\s+FLOVU_PUBLIC_HOST:\s*\$\{FLOVU_PUBLIC_HOST:\?[^}]*\}\s*$/gm) ?? [];
    expect(passed).toHaveLength(2);
    const service = (name) =>
      new RegExp(`^  ${name}:\\n(?:(?!^  \\S).*\\n)*?\\s+FLOVU_PUBLIC_HOST:`, 'm');
    expect(compose).toMatch(service('proxy'));
    expect(compose).toMatch(service('app'));
  });
});
