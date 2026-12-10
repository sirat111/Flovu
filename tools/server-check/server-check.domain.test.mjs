import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  deployFiles,
  domainBindingFindings,
  hostNameFindings,
  operatorRouteFindings,
  serverDynamicFindings,
} from './server-check.mjs';
import { expectOnly, naming } from './findings.test-support.mjs';

// Bindung des Türstehers an die Domain: Test- und Produktions-Adresse liegen unter derselben Domain und
// unterscheiden sich nur im Rechnernamen. Der Name steht nie in einer Datei, sondern kommt als
// FLOVU_PUBLIC_HOST aus der Server-Umgebung. Jeder Weg des Türstehers verlangt diesen Namen (Host-Regel);
// die HTTPS-Wege holen ihr Zertifikat bei der Zertifikatsstelle und laufen mit TLS ab 1.2 und strenger SNI.
// Namen unter `.test` sind erfunden.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = 'Host(`{{ env "FLOVU_PUBLIC_HOST" }}`)';
const OPERATOR = 'Host(`{{ env "FLOVU_OPERATOR_HOST" }}`)';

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

// Wege des Betreiber-Bereichs (ADR 0071 Punkt 1): eigener Name aus FLOVU_OPERATOR_HOST, eigener Bremstopf, auf
// Port 80 wie die übrigen; unter dem Namen der Restaurants enden Betreiber-Wege im leeren Dienst des Türstehers.
function operatorRoutes({
  operatorRule = `${OPERATOR} && PathPrefix(\`/\`)`,
  operatorMiddlewares = 'hsts, limit-operator',
  operatorService = 'fluvo',
  blockRule = `${HOST} && PathRegexp(\`(?i)^/+api/+operator\`)`,
  blockService = 'noop@internal',
  blockMiddlewares = 'hsts, reject-operator-path',
  blockPriority = null,
  appMiddlewares = 'hsts, limit-general',
  appPriority = null,
  rejectOperatorPath = ['    reject-operator-path:', '      ipAllowList:', "        sourceRange: ['255.255.255.255/32']"],
  plaintextPagesRule = `${OPERATOR} && PathPrefix(\`/\`)`,
  plaintextApiRule = `${OPERATOR} && (Path(\`/api\`) || PathPrefix(\`/api/\`))`,
  limitOperator = ['    limit-operator:', '      rateLimit:', '        average: 5', '        burst: 60',
    '        sourceCriterion:', '          ipStrategy:', '            ipv6Subnet: 64'],
} = {}) {
  const router = (name, entry, rule, middlewares, service, priority = null) => [
    `    ${name}:`,
    `      entryPoints: [${entry}]`,
    `      rule: '${rule}'`,
    ...(priority === null ? [] : [`      priority: ${priority}`]),
    ...(middlewares === null ? [] : [`      middlewares: [${middlewares}]`]),
    `      service: ${service}`,
    ...(entry === 'websecure' ? ['      tls:', '        certResolver: letsencrypt'] : []),
  ];
  return [
    'http:',
    '  routers:',
    ...router('operator-plaintext-api', 'web', plaintextApiRule, 'reject-plaintext', 'noop@internal'),
    ...router('operator-plaintext-pages', 'web', plaintextPagesRule, 'to-https', 'noop@internal'),
    ...router('operator', 'websecure', operatorRule, operatorMiddlewares, operatorService),
    ...router('operator-api-elsewhere', 'websecure', blockRule, blockMiddlewares, blockService, blockPriority),
    ...router('app', 'websecure', `${HOST} && PathPrefix(\`/\`)`, appMiddlewares, 'fluvo', appPriority),
    '  middlewares:',
    ...rejectOperatorPath,
    ...limitOperator,
    '',
  ].join('\n');
}

const operatorFiles = (options) => ({
  'deploy/server/proxy/dynamic/fluvo.yml': `${operatorRoutes(options)}${tlsOptions()}`,
});

describe('domainBindingFindings mit dem Betreiber-Namen', () => {
  it('nimmt Wege an, die an FLOVU_OPERATOR_HOST gebunden sind', () => {
    expect(domainBindingFindings(operatorFiles())).toEqual([]);
  });
});

describe('operatorRouteFindings', () => {
  it('ergibt keinen Befund für eigene Wege, eigenen Topf und den gesperrten Weg unter dem Restaurant-Namen', () => {
    expect(operatorRouteFindings(operatorFiles())).toEqual([]);
  });

  it('meldet einen Betreiber-Bereich ohne HTTPS-Weg zum Programm', () => {
    expectOnly(
      operatorRouteFindings(
        operatorFiles({
          operatorRule: `${HOST} && PathPrefix(\`/betrieb\`)`,
          operatorMiddlewares: 'hsts, limit-general',
        }),
      ),
      'FLOVU_OPERATOR_HOST',
    );
  });

  it('meldet den Betreiber-Weg ohne eigenen Bremstopf oder im Topf der Restaurants', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ operatorMiddlewares: 'hsts' })),
      '\\boperator\\b',
      'limit-operator',
    );
    expect(
      operatorRouteFindings(operatorFiles({ operatorMiddlewares: 'hsts, limit-operator, limit-general' })),
    ).toEqual([naming('\\boperator\\b', 'limit-general')]);
  });

  it('meldet den Betreiber-Weg ohne HSTS', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ operatorMiddlewares: 'limit-operator' })),
      '\\boperator\\b',
      'hsts',
    );
  });

  it('meldet einen Weg der Restaurants im Topf des Betreiber-Bereichs', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ appMiddlewares: 'hsts, limit-operator' })),
      '\\bapp\\b',
      'limit-operator',
    );
  });

  it('meldet einen fehlenden Bremstopf limit-operator oder einen ohne /64', () => {
    expectOnly(operatorRouteFindings(operatorFiles({ limitOperator: [] })), 'limit-operator');
    const wide = ['    limit-operator:', '      rateLimit:', '        average: 5'];
    expectOnly(operatorRouteFindings(operatorFiles({ limitOperator: wide })), 'limit-operator', '64');
  });

  it('meldet Betreiber-Wege, die unter dem Namen der Restaurants das Programm erreichen', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockService: 'fluvo' })),
      '/api/operator',
    );
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockRule: `${HOST} && PathPrefix(\`/api/operator/\`)` })),
      '/api/operator',
    );
  });

  // Die Sperre soll jede Schreibweise treffen, unter der das Programm /api/operator sähe: Groß- und Kleinschreibung,
  // doppelte Schrägstriche, angehängte Zeichen wie `;` — die schmale Regel ließe sie durch.
  it('meldet eine Sperre, die nur die genaue Schreibweise von /api/operator trifft', () => {
    expectOnly(
      operatorRouteFindings(
        operatorFiles({
          blockRule: `${HOST} && (Path(\`/api/operator\`) || PathPrefix(\`/api/operator/\`))`,
        }),
      ),
      '/api/operator',
    );
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockRule: `${HOST} && PathRegexp(\`^/api/operator\`)` })),
      '/api/operator',
    );
  });

  it('meldet eine Sperre ohne die Ablehnungs-Middleware, auch wenn sie im leeren Dienst endet', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockMiddlewares: 'hsts' })),
      'operator-api-elsewhere|/api/operator',
      'reject-operator-path',
    );
    expectOnly(
      operatorRouteFindings(operatorFiles({ rejectOperatorPath: [] })),
      'reject-operator-path',
    );
    const open = ['    reject-operator-path:', '      ipAllowList:', "        sourceRange: ['0.0.0.0/0']"];
    expectOnly(operatorRouteFindings(operatorFiles({ rejectOperatorPath: open })), 'reject-operator-path');
  });

  // Traefik ordnet Wege ohne Angabe nach der Länge ihrer Regel; eine ausdrückliche Priorität auf einem Weg unter dem
  // Restaurant-Namen könnte die Sperre überstimmen.
  it('meldet einen Weg unter dem Restaurant-Namen mit ausdrücklicher Priorität', () => {
    expectOnly(operatorRouteFindings(operatorFiles({ appPriority: 5000 })), '\\bapp\\b', 'Priorität');
    expectOnly(operatorRouteFindings(operatorFiles({ appPriority: 1 })), '\\bapp\\b', 'Priorität');
  });

  it('meldet die Sperre selbst mit ausdrücklicher Priorität', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockPriority: 1 })),
      'operator-api-elsewhere',
      'Priorität',
    );
  });

  it('meldet den Betreiber-Namen ohne Klartext-Wege (Umleitung, Ablehnung von /api)', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ plaintextPagesRule: `${HOST} && PathPrefix(\`/\`)` })),
      'FLOVU_OPERATOR_HOST',
      'HTTPS|to-https|Klartext',
    );
    expectOnly(
      operatorRouteFindings(operatorFiles({ plaintextApiRule: `${HOST} && PathPrefix(\`/api/\`)` })),
      'FLOVU_OPERATOR_HOST',
      '/api',
    );
  });
});

describe('hostNameFindings', () => {
  it('ergibt keinen Befund für den Betreiber-Namen aus der Einstellung', () => {
    expect(
      hostNameFindings({
        'deploy/server/proxy/dynamic/routes.yml': operatorRoutes(),
        'deploy/server/compose.yml':
          'services:\n  app:\n    environment:\n      FLOVU_OPERATOR_HOST: ${FLOVU_OPERATOR_HOST:?FLOVU_OPERATOR_HOST fehlt}\n',
      }),
    ).toEqual([]);
  });

  it('meldet einen fest eingetragenen Betreiber-Namen in Compose', () => {
    const path = 'deploy/server/compose.yml';
    expectOnly(
      hostNameFindings({
        [path]: 'services:\n  proxy:\n    environment:\n      FLOVU_OPERATOR_HOST: betrieb.flovu.test\n',
      }),
      path.replaceAll('.', '\\.'),
    );
  });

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

  it('Wege des Servers gleichen den geteilten bis auf die Bindung an die Domain', () => {
    expect(
      serverDynamicFindings(
        readFileSync(join(ROOT, 'deploy', 'server', 'proxy', 'dynamic', 'fluvo.yml'), 'utf8'),
        readFileSync(join(ROOT, 'deploy', 'proxy', 'dynamic', 'fluvo.yml'), 'utf8'),
      ),
    ).toEqual([]);
  });

  it('der Betreiber-Bereich hat eigene Wege, eigenen Topf, und unter dem Restaurant-Namen endet er am Türsteher', () => {
    expect(operatorRouteFindings(serverDynamicFiles())).toEqual([]);
  });

  it('Compose reicht FLOVU_OPERATOR_HOST aus der Server-Umgebung an Türsteher und Programm, an niemanden sonst', () => {
    const compose = readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8');
    const passed =
      compose.match(/^\s+FLOVU_OPERATOR_HOST:\s*\$\{FLOVU_OPERATOR_HOST:\?[^}]*\}\s*$/gm) ?? [];
    expect(passed).toHaveLength(2);
    const service = (name) =>
      new RegExp(`^  ${name}:\\n(?:(?!^  \\S).*\\n)*?\\s+FLOVU_OPERATOR_HOST:`, 'm');
    expect(compose).toMatch(service('proxy'));
    expect(compose).toMatch(service('app'));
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
