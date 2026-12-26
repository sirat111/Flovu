import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  domainBindingFindings,
  hostNameFindings,
  operatorRouteFindings,
  serverDynamicFindings,
  templateCommentFindings,
} from './proxy-routes-check.mjs';
import { deployFiles, operatorAllowComposeFindings } from './server-check.mjs';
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
    const one = {
      'deploy/server/proxy/dynamic/fluvo.yml': `${routes()}${tlsOptions({ minVersion: 'VersionTLS13' })}`,
    };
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
      domainBindingFindings(
        files(routes({ appRule: 'Host(`test.flovu.test`) && PathPrefix(`/`)' })),
      ),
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
      domainBindingFindings(
        files(routes({ appTls: ['      tls:', '        certResolver: other'] })),
      ),
      '\\bapp\\b',
      'certResolver',
    );
    expectOnly(
      domainBindingFindings(files(routes({ appTls: [] }))),
      '\\bapp\\b',
      'certResolver|tls',
    );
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

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11): die Einträge nur aus FLOVU_OPERATOR_ALLOW,
// jeder in Anführungszeichen, ohne Vorgabe im Template. Ein Eintrag mit anderen Zeichen als denen einer CIDR wird im
// Template durch einen ersetzt, auf den kein Absender passt: Er kann die YAML-Datei nicht brechen und schließt immer.
const ALLOW_ENTRY = (check = '^[0-9a-fA-F.:/]+$', blocked = '255.255.255.255/32') =>
  `          - '{{ if regexMatch "${check}" . }}{{ . }}{{ else }}${blocked}{{ end }}'`;
const OPERATOR_ALLOW = [
  '    operator-allow:',
  '      ipAllowList:',
  '        sourceRange:',
  '          #{{ range splitList "," (env "FLOVU_OPERATOR_ALLOW") }}',
  ALLOW_ENTRY(),
  '          #{{ end }}',
];

// Wege des Betreiber-Bereichs (ADR 0071 Punkt 1): eigener Name aus FLOVU_OPERATOR_HOST, eigener Bremstopf, auf
// Port 80 wie die übrigen; unter dem Namen der Restaurants enden Betreiber-Wege im leeren Dienst des Türstehers.
function operatorRoutes({
  operatorRule = `${OPERATOR} && PathPrefix(\`/\`)`,
  operatorMiddlewares = 'hsts, operator-allow, limit-operator',
  operatorService = 'fluvo',
  operatorPriority = 1000,
  blockRule = `${HOST} && PathRegexp(\`(?i)^/+api/+operator\`)`,
  blockService = 'noop@internal',
  blockMiddlewares = 'hsts, reject-operator-path',
  blockPriority = 999,
  appMiddlewares = 'hsts, limit-general',
  appPriority = null,
  rejectOperatorPath = [
    '    reject-operator-path:',
    '      ipAllowList:',
    "        sourceRange: ['255.255.255.255/32']",
  ],
  plaintextPagesRule = `${OPERATOR} && PathPrefix(\`/\`)`,
  plaintextApiRule = `${OPERATOR} && (Path(\`/api\`) || PathPrefix(\`/api/\`))`,
  limitOperator = [
    '    limit-operator:',
    '      rateLimit:',
    '        average: 5',
    '        burst: 60',
    '        sourceCriterion:',
    '          ipStrategy:',
    '            ipv6Subnet: 64',
  ],
  operatorAllow = OPERATOR_ALLOW,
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
    ...router(
      'operator-plaintext-api',
      'web',
      plaintextApiRule,
      'reject-plaintext',
      'noop@internal',
    ),
    ...router('operator-plaintext-pages', 'web', plaintextPagesRule, 'to-https', 'noop@internal'),
    ...router(
      'operator',
      'websecure',
      operatorRule,
      operatorMiddlewares,
      operatorService,
      operatorPriority,
    ),
    ...router(
      'operator-api-elsewhere',
      'websecure',
      blockRule,
      blockMiddlewares,
      blockService,
      blockPriority,
    ),
    ...router(
      'app',
      'websecure',
      `${HOST} && PathPrefix(\`/\`)`,
      appMiddlewares,
      'fluvo',
      appPriority,
    ),
    '  middlewares:',
    ...rejectOperatorPath,
    ...operatorAllow,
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
          operatorPriority: null,
        }),
      ),
      'FLOVU_OPERATOR_HOST',
    );
  });

  it('meldet den Betreiber-Weg ohne eigenen Bremstopf oder im Topf der Restaurants', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ operatorMiddlewares: 'hsts, operator-allow' })),
      '\\boperator\\b',
      'limit-operator',
    );
    expect(
      operatorRouteFindings(
        operatorFiles({
          operatorMiddlewares: 'hsts, operator-allow, limit-operator, limit-general',
        }),
      ),
    ).toEqual([naming('\\boperator\\b', 'limit-general')]);
  });

  it('meldet den Betreiber-Weg ohne HSTS', () => {
    expectOnly(
      operatorRouteFindings(
        operatorFiles({ operatorMiddlewares: 'operator-allow, limit-operator' }),
      ),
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
    expectOnly(
      operatorRouteFindings(operatorFiles({ limitOperator: wide })),
      'limit-operator',
      '64',
    );
  });

  it('meldet Betreiber-Wege, die unter dem Namen der Restaurants das Programm erreichen', () => {
    expectOnly(operatorRouteFindings(operatorFiles({ blockService: 'fluvo' })), '/api/operator');
    expectOnly(
      operatorRouteFindings(
        operatorFiles({ blockRule: `${HOST} && PathPrefix(\`/api/operator/\`)` }),
      ),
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
      operatorRouteFindings(
        operatorFiles({ blockRule: `${HOST} && PathRegexp(\`^/api/operator\`)` }),
      ),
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
    const open = [
      '    reject-operator-path:',
      '      ipAllowList:',
      "        sourceRange: ['0.0.0.0/0']",
    ];
    expectOnly(
      operatorRouteFindings(operatorFiles({ rejectOperatorPath: open })),
      'reject-operator-path',
    );
  });

  // Traefik ordnet Wege ohne Angabe nach der Länge ihrer Regel; eine ausdrückliche Priorität auf einem anderen Weg unter
  // dem Restaurant-Namen könnte die Sperre überstimmen.
  it('meldet einen Weg unter dem Restaurant-Namen mit ausdrücklicher Priorität', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ appPriority: 5000 })),
      '\\bapp\\b',
      'Priorität',
    );
    expectOnly(operatorRouteFindings(operatorFiles({ appPriority: 1 })), '\\bapp\\b', 'Priorität');
  });

  // Ohne feste Priorität gewönne die Sperre nur über die Länge ihrer Regel; ein späterer allgemeiner Weg mit längerer
  // Regel ginge ihr vor.
  it('meldet die Sperre ohne ausdrückliche Priorität', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockPriority: null })),
      'operator-api-elsewhere',
      'Priorität',
    );
  });

  it('meldet eine Sperre, deren Priorität nicht über jedem Weg der Restaurants liegt', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockPriority: 1 })),
      'operator-api-elsewhere',
      'Priorität',
    );
    // Ohne Angabe gilt für `app` die Länge seiner Regel; Gleichstand reicht nicht.
    const appRule = `${HOST} && PathPrefix(\`/\`)`;
    expectOnly(
      operatorRouteFindings(operatorFiles({ blockPriority: appRule.length })),
      'operator-api-elsewhere',
      'Priorität',
    );
    expect(operatorRouteFindings(operatorFiles({ blockPriority: appRule.length + 1 }))).toEqual([]);
  });

  // In der geteilten Datei hat die Sperre keine Host-Regel; läge sie über den Betreiber-Wegen, sperrte sie dort auch
  // den Betreiber-Namen.
  it('meldet eine Sperre, deren Priorität nicht unter den Betreiber-Wegen liegt', () => {
    for (const blockPriority of [1000, 5000]) {
      expectOnly(
        operatorRouteFindings(operatorFiles({ blockPriority })),
        'operator-api-elsewhere',
        'Priorität',
      );
    }
  });

  it('meldet den Betreiber-Namen ohne Klartext-Wege (Umleitung, Ablehnung von /api)', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ plaintextPagesRule: `${HOST} && PathPrefix(\`/\`)` })),
      'FLOVU_OPERATOR_HOST',
      'HTTPS|to-https|Klartext',
    );
    expectOnly(
      operatorRouteFindings(
        operatorFiles({ plaintextApiRule: `${HOST} && PathPrefix(\`/api/\`)` }),
      ),
      'FLOVU_OPERATOR_HOST',
      '/api',
    );
  });
});

// Notweg als Einstellung (ADR 0071 Nachtrag 2026-12-11): Jeder HTTPS-Weg des Betreiber-Namens läuft über die eine
// Erlaubnisliste operator-allow, vor dem Bremstopf; kein anderer Weg trägt sie, und kein Weg auf dem Betreiber-Namen
// kommt an ihr vorbei.
describe('operatorRouteFindings: Erlaubnisliste operator-allow', () => {
  const allowWith = (...lines) => [...OPERATOR_ALLOW.slice(0, 3), ...lines];
  const extraRouter = (name, rule, middlewares, priority) =>
    [
      'http:',
      '  routers:',
      `    ${name}:`,
      '      entryPoints: [websecure]',
      `      rule: '${rule}'`,
      ...(priority === undefined ? [] : [`      priority: ${priority}`]),
      `      middlewares: [${middlewares}]`,
      '      service: fluvo',
      '      tls:',
      '        certResolver: letsencrypt',
      '',
    ].join('\n');

  it('meldet den HTTPS-Weg des Betreiber-Namens ohne operator-allow', () => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ operatorMiddlewares: 'hsts, limit-operator' })),
      '\\boperator\\b',
      'operator-allow',
    );
  });

  it('meldet operator-allow erst nach dem Bremstopf limit-operator', () => {
    expectOnly(
      operatorRouteFindings(
        operatorFiles({ operatorMiddlewares: 'hsts, limit-operator, operator-allow' }),
      ),
      '\\boperator\\b',
      'operator-allow',
      'limit-operator',
    );
  });

  it('meldet operator-allow an einem Weg der Restaurants oder einem Klartext-Weg des Betreiber-Namens', () => {
    expectOnly(
      operatorRouteFindings(
        operatorFiles({ appMiddlewares: 'hsts, operator-allow, limit-general' }),
      ),
      '\\bapp\\b',
      'operator-allow',
    );
    const files = operatorFiles();
    const path = 'deploy/server/proxy/dynamic/fluvo.yml';
    files[path] = files[path].replace(
      'middlewares: [to-https]',
      'middlewares: [operator-allow, to-https]',
    );
    // Die Umleitung meldet zusätzlich, dass ihr Weg nicht mehr genau to-https trägt.
    expect(operatorRouteFindings(files)).toEqual(
      expect.arrayContaining([naming('operator-plaintext-pages', 'operator-allow')]),
    );
  });

  it('meldet eine fehlende oder doppelte Definition von operator-allow', () => {
    expectOnly(operatorRouteFindings(operatorFiles({ operatorAllow: [] })), 'operator-allow');
    expectOnly(
      operatorRouteFindings({
        ...operatorFiles(),
        'deploy/server/proxy/dynamic/zweite.yml': [
          'http:',
          '  middlewares:',
          ...OPERATOR_ALLOW,
          '',
        ].join('\n'),
      }),
      'operator-allow',
    );
  });

  it.each([
    ['eine feste Adresse', allowWith("          - '192.0.2.10/32'")],
    [
      'eine feste IPv6-Adresse neben dem Template',
      [...OPERATOR_ALLOW, "          - '2001:db8::/32'"],
    ],
    [
      'eine Vorgabe im Template',
      allowWith(
        '          #{{ range splitList "," (env "FLOVU_OPERATOR_ALLOW" | default "0.0.0.0/0") }}',
        ALLOW_ENTRY(),
        '          #{{ end }}',
      ),
    ],
    [
      'Einträge ohne Anführungszeichen',
      allowWith(OPERATOR_ALLOW[3], ALLOW_ENTRY().replace(/'/g, ''), OPERATOR_ALLOW[5]),
    ],
    [
      'eine andere Einstellung',
      OPERATOR_ALLOW.map((line) => line.replace('FLOVU_OPERATOR_ALLOW', 'FLOVU_ALLOW')),
    ],
    [
      'Einträgen ohne Zeichenprüfung',
      allowWith(OPERATOR_ALLOW[3], "          - '{{ . }}'", OPERATOR_ALLOW[5]),
    ],
    [
      'einer Zeichenprüfung, die alles durchlässt',
      allowWith(OPERATOR_ALLOW[3], ALLOW_ENTRY('^.+$'), OPERATOR_ALLOW[5]),
    ],
    [
      'einer Zeichenprüfung, die Anführungszeichen und Raute durchlässt',
      allowWith(OPERATOR_ALLOW[3], ALLOW_ENTRY("^[0-9a-fA-F.:/'#]+$"), OPERATOR_ALLOW[5]),
    ],
    [
      'einem Ersatz-Eintrag, der alle zulässt',
      allowWith(OPERATOR_ALLOW[3], ALLOW_ENTRY(undefined, '0.0.0.0/0'), OPERATOR_ALLOW[5]),
    ],
    [
      'einem Ersatz-Eintrag mit fester Adresse',
      allowWith(OPERATOR_ALLOW[3], ALLOW_ENTRY(undefined, '192.0.2.10/32'), OPERATOR_ALLOW[5]),
    ],
  ])(
    'meldet eine Erlaubnisliste mit %s statt nur aus FLOVU_OPERATOR_ALLOW',
    (_label, operatorAllow) => {
      expectOnly(operatorRouteFindings(operatorFiles({ operatorAllow })), 'operator-allow');
    },
  );

  it.each([
    ['depth', ['        ipStrategy:', '          depth: 1']],
    ['excludedIPs', ['        ipStrategy:', "          excludedIPs: ['198.51.100.1']"]],
  ])('meldet ipStrategy mit %s an operator-allow', (_label, strategy) => {
    expectOnly(
      operatorRouteFindings(operatorFiles({ operatorAllow: [...OPERATOR_ALLOW, ...strategy] })),
      'operator-allow',
    );
    expect(
      operatorRouteFindings(operatorFiles({ operatorAllow: [...OPERATOR_ALLOW, ...strategy] })),
    ).toEqual(expect.arrayContaining([naming('operator-allow', 'ipStrategy')]));
  });

  // Die frühere Form des Notwegs: eine eigene Datei mit einem Weg höherer Priorität auf dem Betreiber-Namen. Ohne die
  // dauerhafte Liste ginge jeder solche Weg am Notweg vorbei.
  it('meldet einen zweiten HTTPS-Weg auf dem Betreiber-Namen ohne operator-allow, auch mit eigener Liste', () => {
    const findings = operatorRouteFindings({
      ...operatorFiles(),
      'deploy/server/proxy/dynamic/notweg.yml': extraRouter(
        'operator-notweg',
        `${OPERATOR} && PathPrefix(\`/\`)`,
        'hsts, nur-eigene-adresse, limit-operator',
        2000,
      ),
    });
    expectOnly(findings, 'operator-notweg', 'operator-allow');
  });

  it('meldet einen HTTPS-Weg ohne Host-Regel, der dem Betreiber-Weg über die Priorität vorginge', () => {
    expectOnly(
      operatorRouteFindings({
        ...operatorFiles(),
        'deploy/server/proxy/dynamic/extra.yml': extraRouter(
          'catch-all',
          'PathPrefix(`/`)',
          'hsts',
          5000,
        ),
      }),
      'catch-all',
      'operator-allow|FLOVU_OPERATOR_HOST',
    );
  });

  it('nimmt einen zweiten HTTPS-Weg auf dem Betreiber-Namen mit operator-allow vor dem Bremstopf an', () => {
    expect(
      operatorRouteFindings({
        ...operatorFiles(),
        'deploy/server/proxy/dynamic/extra.yml': extraRouter(
          'operator-extra',
          `${OPERATOR} && PathPrefix(\`/extra\`)`,
          'hsts, operator-allow, limit-operator',
          1500,
        ),
      }),
    ).toEqual([]);
  });
});

// Der Wert kommt aus server.env über Compose in die Umgebung des Türstehers. Nur eine fehlende Zeile bekommt die Vorgabe
// „alle erlaubt“ (`-` ohne Doppelpunkt); eine leere Zeile bleibt leer und schließt den Betreiber-Namen.
describe('operatorAllowComposeFindings', () => {
  const ALLOW = "FLOVU_OPERATOR_ALLOW: '${FLOVU_OPERATOR_ALLOW-0.0.0.0/0,::/0}'";
  const compose = ({ proxy = [ALLOW], app = [] } = {}) =>
    [
      'services:',
      '  proxy:',
      '    environment:',
      '      FLOVU_OPERATOR_HOST: ${FLOVU_OPERATOR_HOST:?FLOVU_OPERATOR_HOST fehlt}',
      ...proxy.map((line) => `      ${line}`),
      '  app:',
      '    environment:',
      '      FLOVU_HOST: 0.0.0.0',
      ...app.map((line) => `      ${line}`),
      '',
    ].join('\n');

  it('ergibt keinen Befund für die Vorgabe nur bei fehlender Zeile, nur am Türsteher', () => {
    expect(operatorAllowComposeFindings(compose())).toEqual([]);
    expect(
      operatorAllowComposeFindings(
        compose({ proxy: ['FLOVU_OPERATOR_ALLOW: ${FLOVU_OPERATOR_ALLOW-0.0.0.0/0,::/0}'] }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['fehlt', []],
    [
      'gibt einem leeren Wert die Vorgabe (:-)',
      ["FLOVU_OPERATOR_ALLOW: '${FLOVU_OPERATOR_ALLOW:-0.0.0.0/0,::/0}'"],
    ],
    ['hat eine andere Vorgabe', ["FLOVU_OPERATOR_ALLOW: '${FLOVU_OPERATOR_ALLOW-0.0.0.0/0}'"]],
    ['hat keine Vorgabe', ["FLOVU_OPERATOR_ALLOW: '${FLOVU_OPERATOR_ALLOW}'"]],
    ['verlangt den Wert (:?)', ["FLOVU_OPERATOR_ALLOW: '${FLOVU_OPERATOR_ALLOW:?fehlt}'"]],
    ['ist fest eingetragen', ["FLOVU_OPERATOR_ALLOW: '192.0.2.10/32'"]],
  ])('meldet den Türsteher, wenn FLOVU_OPERATOR_ALLOW %s', (_label, proxy) => {
    expectOnly(
      operatorAllowComposeFindings(compose({ proxy })),
      '\\bproxy\\b',
      'FLOVU_OPERATOR_ALLOW',
    );
  });

  it('meldet FLOVU_OPERATOR_ALLOW in der Umgebung eines anderen Dienstes', () => {
    expectOnly(
      operatorAllowComposeFindings(compose({ app: [ALLOW] })),
      '\\bapp\\b',
      'FLOVU_OPERATOR_ALLOW',
    );
  });
});

// Traefik setzt die Templates in der ganzen Datei ein, auch in Kommentaren. Ein `{{` in einem Kommentar wäre ein
// Template-Befehl; ist er ungültig, verwirft Traefik die ganze Datei samt den Wegen der Restaurants.
describe('templateCommentFindings', () => {
  it('nimmt Template-Befehle hinter einem # am Zeilenanfang und in Werten an', () => {
    expect(templateCommentFindings(operatorFiles())).toEqual([]);
  });

  it.each([
    ['einem Kommentar für sich', '    # Die Zeilen `#{{ … }}` sind Template-Befehle'],
    ['einem Kommentar hinter einem Wert', '      port: \'443\' # sonst {{ env "X" }}'],
  ])('meldet {{ in %s und nennt die Datei', (_label, line) => {
    const path = 'deploy/server/proxy/dynamic/fluvo.yml';
    expectOnly(
      templateCommentFindings({ [path]: `http:\n  middlewares:\n${line}\n` }),
      'fluvo\\.yml',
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
        [path]:
          'services:\n  proxy:\n    environment:\n      FLOVU_OPERATOR_HOST: betrieb.flovu.test\n',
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
    [
      'eine Host-Regel',
      'deploy/server/proxy/dynamic/routes.yml',
      "rule: 'Host(`test.flovu.test`)'",
    ],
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
  if (source === undefined)
    throw new Error('compose.yml bindet keinen Ordner nach /etc/traefik/dynamic');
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

  it('kein Template-Befehl in einem Kommentar der Wege', () => {
    expect(
      templateCommentFindings({
        ...serverDynamicFiles(),
        'deploy/proxy/dynamic/fluvo.yml': readFileSync(
          join(ROOT, 'deploy', 'proxy', 'dynamic', 'fluvo.yml'),
          'utf8',
        ),
      }),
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

  // Die Template-Befehle stehen hinter `#`; der Abgleich darf sie nicht als Kommentar übergehen.
  it('meldet geteilte Wege, deren Erlaubnisliste eine andere Einstellung einsetzt', () => {
    const server = readFileSync(
      join(ROOT, 'deploy', 'server', 'proxy', 'dynamic', 'fluvo.yml'),
      'utf8',
    );
    const shared = readFileSync(join(ROOT, 'deploy', 'proxy', 'dynamic', 'fluvo.yml'), 'utf8');
    const changedShared = shared.replace('(env "FLOVU_OPERATOR_ALLOW")', '(env "FLOVU_ALLOW")');
    expect(changedShared).not.toBe(shared);
    expectOnly(serverDynamicFindings(server, changedShared), 'deploy/proxy');
  });

  it('die geteilten Wege tragen dieselbe Erlaubnisliste aus FLOVU_OPERATOR_ALLOW wie die des Servers', () => {
    const shared = readFileSync(join(ROOT, 'deploy', 'proxy', 'dynamic', 'fluvo.yml'), 'utf8');
    expect(shared).toContain(OPERATOR_ALLOW.join('\n'));
  });

  it('Compose reicht FLOVU_OPERATOR_ALLOW nur an den Türsteher, mit Vorgabe nur für eine fehlende Zeile', () => {
    expect(
      operatorAllowComposeFindings(
        readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8'),
      ),
    ).toEqual([]);
  });

  it('Compose reicht FLOVU_PUBLIC_HOST aus der Server-Umgebung an Türsteher und Programm', () => {
    const compose = readFileSync(join(ROOT, 'deploy', 'server', 'compose.yml'), 'utf8');
    const passed =
      compose.match(/^\s+FLOVU_PUBLIC_HOST:\s*\$\{FLOVU_PUBLIC_HOST:\?[^}]*\}\s*$/gm) ?? [];
    expect(passed).toHaveLength(2);
    const service = (name) =>
      new RegExp(`^  ${name}:\\n(?:(?!^  \\S).*\\n)*?\\s+FLOVU_PUBLIC_HOST:`, 'm');
    expect(compose).toMatch(service('proxy'));
    expect(compose).toMatch(service('app'));
  });
});
