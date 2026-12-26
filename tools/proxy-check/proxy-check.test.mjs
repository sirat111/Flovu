import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  dynamicConfigFindings,
  forwardingFindings,
  logFindings,
  operatorPathFindings,
  plaintextFindings,
  staticConfigFindings,
  throttleFindings,
  transportFindings,
} from './proxy-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

describe('Einstellungen des Türstehers im Repo', () => {
  it('statische Einstellungen: nur Datei-Anbieter, nichts nach außen, Protokoll nur Fehler', () => {
    expect(staticConfigFindings(read('deploy', 'proxy', 'traefik.yml'))).toEqual([]);
  });

  it('Transport zu fluvo schließt ruhende Verbindungen vor fluvo (Keep-alive 72 s)', () => {
    expect(transportFindings(read('deploy', 'proxy', 'dynamic', 'fluvo.yml'))).toEqual([]);
    expect(
      transportFindings('        idleConnTimeout: 90s\n        serversTransport: fluvo\n'),
    ).toEqual(['ruhende Verbindungen zu fluvo nicht vor fluvo geschlossen']);
    expect(transportFindings('        idleConnTimeout: 60s\n')).toEqual([
      'Dienst fluvo ohne eigenen Transport',
    ]);
  });

  // Der Türsteher lädt den ganzen Ordner; geprüft wird nur diese eine Datei.
  it('dynamische Einstellungen: im Ordner liegt nur die geprüfte Datei', () => {
    for (const folder of [
      ['deploy', 'proxy'],
      ['deploy', 'server', 'proxy'],
    ]) {
      expect(readdirSync(join(ROOT, ...folder, 'dynamic')), folder.join('/')).toEqual([
        'fluvo.yml',
      ]);
    }
  });

  it('dynamische Einstellungen: drei Bremsen mit /64, HSTS ohne Unter-Adressen und Vorladeliste', () => {
    expect(dynamicConfigFindings(read('deploy', 'proxy', 'dynamic', 'fluvo.yml'))).toEqual([]);
  });
});

describe('staticConfigFindings', () => {
  const base =
    'global:\n  checkNewVersion: false\n  sendAnonymousUsage: false\nlog:\n  level: ERROR\n';

  it('meldet Docker-Anbieter, Dashboard/API, Zugriffsprotokoll und Vertrauen in Absender-Angaben', () => {
    const text = `${base}providers:\n  docker: {}\napi:\n  dashboard: true\naccessLog: {}\nentryPoints:\n  web:\n    forwardedHeaders:\n      insecure: true\n`;
    expect(staticConfigFindings(text)).toEqual(
      expect.arrayContaining([
        'verbotener Eintrag: docker',
        'verbotener Eintrag: api',
        'verbotener Eintrag: dashboard',
        'verbotener Eintrag: accessLog',
        'verbotener Eintrag: forwardedHeaders',
      ]),
    );
  });

  it('verlangt ausdrücklich abgeschaltete Versionsprüfung und Nutzungsmeldung', () => {
    expect(staticConfigFindings('log:\n  level: ERROR\n')).toEqual([
      'Versionsprüfung nach außen nicht ausdrücklich aus',
      'anonyme Nutzungsmeldung nicht ausdrücklich aus',
    ]);
  });

  it('meldet Kurzschreibweise, in der ein Eintrag der Suche entginge', () => {
    expect(staticConfigFindings(`${base}providers: { docker: {} }\n`)).toEqual([
      'Kurzschreibweise oder Schlüssel in Anführungszeichen',
    ]);
  });

  it('Kommentare zählen nicht als Einstellung', () => {
    expect(staticConfigFindings(`${base}# docker: verboten\n`)).toEqual([]);
  });
});

describe('dynamicConfigFindings', () => {
  const limit = (subnet) =>
    `      rateLimit:\n        average: 1\n        sourceCriterion:\n          ipStrategy:\n            ipv6Subnet: ${subnet}\n`;
  const hsts = '        stsIncludeSubdomains: false\n        stsPreload: false\n';
  const router = (name, rule, middleware, service) =>
    `    ${name}:\n      entryPoints: [web]\n      rule: '${rule}'\n      middlewares: [${middleware}]\n      service: ${service}\n`;
  const plaintext =
    router('plaintext-api', 'PathPrefix(`/api/`)', 'reject-plaintext', 'noop@internal') +
    router('plaintext-pages', 'PathPrefix(`/`)', 'to-https', 'noop@internal');

  it('meldet eine Bremse ohne /64', () => {
    expect(
      dynamicConfigFindings(`${plaintext}${limit(64)}${limit(64)}${limit(128)}${hsts}`),
    ).toEqual(['nicht jede Bremse kürzt IPv6 auf /64']);
  });

  // Drei Töpfe je Absender: Drucker, übriger Verkehr der Restaurants und der Betreiber-Bereich (ADR 0071 Punkt 1).
  it('meldet eine fehlende Bremse', () => {
    expect(dynamicConfigFindings(`${plaintext}${limit(64)}${limit(64)}${hsts}`)).toEqual([
      'erwartet drei Bremsen, gefunden 2',
    ]);
  });

  it('meldet eine Bremse, die die Absender-Angabe liest', () => {
    expect(
      dynamicConfigFindings(
        `${plaintext}${limit(64)}${limit(64)}${limit(64)}            depth: 1\n${hsts}`,
      ),
    ).toEqual(['Bremse liest die Absender-Angabe statt der Socket-Adresse']);
  });

  it('meldet eine Bremse mit ausgenommenen Adressen', () => {
    expect(
      dynamicConfigFindings(
        `${plaintext}${limit(64)}${limit(64)}${limit(64)}            excludedIPs: [x]\n${hsts}`,
      ),
    ).toEqual(['Bremse liest die Absender-Angabe statt der Socket-Adresse']);
  });

  it('meldet eine Bremse, deren Schlüssel der Client bestimmt', () => {
    expect(
      dynamicConfigFindings(
        `${plaintext}${limit(64)}${limit(64)}${limit(64)}          requestHeaderName: X-Forwarded-For\n${hsts}`,
      ),
    ).toEqual(['Bremse liest die Absender-Angabe statt der Socket-Adresse']);
  });

  it('meldet Verdichten und Puffern am Türsteher: sie träfen auch /api und die Live-Meldung', () => {
    for (const kind of ['compress', 'buffering', 'Compress']) {
      const middleware = `    kleiner:\n      ${kind}:\n        minResponseBodyBytes: 1024\n`;
      expect(
        dynamicConfigFindings(
          `${plaintext}${limit(64)}${limit(64)}${limit(64)}${middleware}${hsts}`,
        ),
        kind,
      ).toEqual(['Türsteher verdichtet oder puffert Antworten']);
    }
  });

  it('meldet Kurzschreibweise und Schlüssel in Anführungszeichen, lässt `tls: {}` zu', () => {
    const base = `${plaintext}${limit(64)}${limit(64)}${limit(64)}${hsts}      tls: {}\n`;
    expect(dynamicConfigFindings(base)).toEqual([]);
    expect(dynamicConfigFindings(`${base}          ipStrategy: { depth: 1 }\n`)).toEqual([
      'Kurzschreibweise oder Schlüssel in Anführungszeichen',
    ]);
    expect(dynamicConfigFindings(`${base}          "depth": 1\n`)).toEqual([
      'Kurzschreibweise oder Schlüssel in Anführungszeichen',
    ]);
  });

  // Nur eine Schreibweise ist erlaubt; alles andere ist ein Befund, auch wenn es harmlos wäre.
  it.each([
    [
      'Eintrag in Anführungszeichen',
      '    other:\n      entryPoints:\n        - "web"\n      service: fluvo\n',
    ],
    [
      'Liste in der nächsten Zeile',
      '    other:\n      entryPoints:\n        [web]\n      service: fluvo\n',
    ],
    ['zwei Eingänge', '    other:\n      entryPoints: [web, websecure]\n      service: fluvo\n'],
  ])('weist entryPoints in anderer Schreibweise ab: %s', (_label, extra) => {
    expect(
      dynamicConfigFindings(`${plaintext}${extra}${limit(64)}${limit(64)}${limit(64)}${hsts}`),
    ).toContain('entryPoints nur als [web] oder [websecure]');
  });

  it('ein Router mit Punkt im Namen versteckt sich nicht im Block des vorigen', () => {
    const sneaky =
      '    sneaky.v2:\n      entryPoints: [web]\n      rule: x\n      service: fluvo\n';
    expect(
      dynamicConfigFindings(`${plaintext}${sneaky}${limit(64)}${limit(64)}${limit(64)}${hsts}`),
    ).toContain('ein Klartext-Weg kann fluvo erreichen');
  });

  it('erkennt Klartext-Wege in jeder Listen-Schreibweise', () => {
    const twoEntries =
      '    printer:\n      entryPoints: [web, websecure]\n      rule: x\n      service: fluvo\n';
    const blockList =
      '    other:\n      entryPoints:\n        - websecure\n        - web\n      service: fluvo\n';
    for (const extra of [twoEntries, blockList]) {
      expect(
        dynamicConfigFindings(`${plaintext}${extra}${limit(64)}${limit(64)}${limit(64)}${hsts}`),
      ).toContain('entryPoints nur als [web] oder [websecure]');
    }
    expect(
      dynamicConfigFindings(`${plaintext}${twoEntries}${limit(64)}${limit(64)}${limit(64)}${hsts}`),
    ).toContain('ein Klartext-Weg kann fluvo erreichen');
  });

  it('meldet einen Klartext-Weg zu fluvo und /api ohne Ablehnung', () => {
    const leaky = router('plaintext-api', 'PathPrefix(`/api/`)', 'to-https', 'fluvo');
    expect(dynamicConfigFindings(`${leaky}${limit(64)}${limit(64)}${limit(64)}${hsts}`)).toEqual([
      'ein Klartext-Weg kann fluvo erreichen',
      '/api ohne HTTPS wird nicht abgelehnt',
    ]);
  });

  it('meldet HSTS mit Unter-Adressen oder Vorladeliste', () => {
    expect(dynamicConfigFindings(`${plaintext}${limit(64)}${limit(64)}${limit(64)}`)).toEqual([
      'HSTS mit Unter-Adressen',
      'HSTS mit Vorladeliste',
    ]);
  });
});

describe('throttleFindings', () => {
  it('erwartete Bremse muss mindestens einmal greifen', () => {
    expect(throttleFindings('a', { 200: 50 }, { expectThrottled: true })).toEqual([
      'a: nicht gebremst',
    ]);
    expect(throttleFindings('a', { 200: 300, 429: 100 }, { expectThrottled: true })).toEqual([]);
  });

  it('ungebremst heißt kein einziges 429', () => {
    expect(throttleFindings('b', { 200: 49, 429: 1 }, { expectThrottled: false })).toEqual([
      'b: 1× gebremst, erwartet keinmal',
    ]);
  });

  it('andere Status sind ein Befund', () => {
    expect(throttleFindings('c', { 200: 1, 502: 1 }, { expectThrottled: false })).toEqual([
      'c: unerwarteter Status 502',
    ]);
  });
});

describe('forwardingFindings', () => {
  const expected = {
    label: 'IPv4',
    clientIp: '10.154.0.50',
    host: 'app.fluvo-check.test',
    proxySocket: '10.155.0.2',
    hstsSeconds: '86400',
  };
  const response = (seen, headers = {}) => ({
    status: 200,
    body: JSON.stringify({
      forwardedFor: '10.154.0.50',
      host: 'app.fluvo-check.test',
      socket: '10.155.0.2',
      ...seen,
    }),
    headers: {
      'strict-transport-security': 'max-age=86400',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'",
      ...headers,
    },
  });

  it('bestanden, wenn alles stimmt', () => {
    expect(forwardingFindings(response({}), expected)).toEqual([]);
  });

  it('eine verlängerte Absender-Angabe ist nicht die echte', () => {
    expect(
      forwardingFindings(response({ forwardedFor: '203.0.113.66, 10.154.0.50' }), expected),
    ).toEqual(['IPv4: Absender-Angabe nicht die echte']);
  });

  it('meldet veränderten Rechnernamen, fremden Socket, fehlende Header', () => {
    expect(
      forwardingFindings(
        response(
          { host: 'fluvo:3000', socket: '10.155.0.9' },
          {
            'strict-transport-security': 'max-age=86400; includeSubDomains',
            'x-content-type-options': undefined,
          },
        ),
        expected,
      ),
    ).toEqual([
      'IPv4: Rechnername verändert',
      'IPv4: Anfrage nicht vom Türsteher',
      'IPv4: HSTS fehlt oder falsch',
      'IPv4: Sicherheits-Header des Programms fehlt',
    ]);
  });
});

// Betreiber-Bereich (ADR 0071 Punkt 1): Unter seinem eigenen Namen erreicht /api/operator das Programm, unter
// jedem anderen Namen endet es am Türsteher.
describe('operatorPathFindings', () => {
  const HOST = 'betrieb.fluvo-check.test';
  const reached = (host) => ({
    status: 200,
    headers: {},
    body: JSON.stringify({ host, path: '/api/operator/session' }),
  });
  const blocked = { status: 403, headers: {}, body: 'Forbidden' };

  it('bestanden: unter dem Betreiber-Namen beim Programm, sonst 403 am Türsteher', () => {
    expect(
      operatorPathFindings({ operator: reached(HOST), elsewhere: blocked }, { operatorHost: HOST }),
    ).toEqual([]);
  });

  it('meldet /api/operator, das unter dem Namen der Restaurants das Programm erreicht', () => {
    expect(
      operatorPathFindings(
        { operator: reached(HOST), elsewhere: reached('app.fluvo-check.test') },
        { operatorHost: HOST },
      ),
    ).toEqual([
      '/api/operator unter fremdem Namen: Status 200',
      '/api/operator unter fremdem Namen erreicht das Programm',
    ]);
  });

  // Gegenproben: andere Schreibweisen von /api/operator enden ebenso am Türsteher (abgelehnt, nie beim Programm);
  // echte Restaurant-Wege, die ähnlich anfangen, kommen weiter durch.
  const restaurant = (path) => ({
    status: 200,
    headers: {},
    body: JSON.stringify({ host: 'app.fluvo-check.test', path }),
  });
  const rejectedAsMalformed = { status: 400, headers: {}, body: 'Bad Request' };

  it('bestanden: jede Schreibweise abgelehnt, Restaurant-Wege beim Programm', () => {
    expect(
      operatorPathFindings(
        {
          operator: reached(HOST),
          elsewhere: blocked,
          variants: {
            '/API/operator/session': blocked,
            '/api/operator%2Fsession': rejectedAsMalformed,
          },
          restaurant: { '/api/orders': restaurant('/api/orders') },
        },
        { operatorHost: HOST },
      ),
    ).toEqual([]);
  });

  it('meldet eine Schreibweise, die das Programm erreicht, mit ihrem Pfad', () => {
    expect(
      operatorPathFindings(
        {
          operator: reached(HOST),
          elsewhere: blocked,
          variants: {
            '/API/operator/session': blocked,
            '/api//operator/session': reached('app.fluvo-check.test'),
            '/api/operator;x': {
              status: 404,
              headers: {},
              body: JSON.stringify({ host: 'x', path: '/' }),
            },
          },
        },
        { operatorHost: HOST },
      ),
    ).toEqual([
      '/api//operator/session unter fremdem Namen: Status 200',
      '/api//operator/session unter fremdem Namen erreicht das Programm',
      '/api/operator;x unter fremdem Namen: Status 404',
      '/api/operator;x unter fremdem Namen erreicht das Programm',
    ]);
  });

  it('meldet einen Restaurant-Weg, den die Sperre mit trifft', () => {
    expect(
      operatorPathFindings(
        {
          operator: reached(HOST),
          elsewhere: blocked,
          restaurant: { '/api/orders': blocked },
        },
        { operatorHost: HOST },
      ),
    ).toEqual(['Restaurant-Weg /api/orders erreicht das Programm nicht (Status 403)']);
  });

  it('meldet einen Betreiber-Namen, der das Programm nicht oder mit anderem Namen erreicht', () => {
    expect(
      operatorPathFindings({ operator: blocked, elsewhere: blocked }, { operatorHost: HOST }),
    ).toEqual(['Betreiber-Name erreicht das Programm nicht (Status 403)']);
    expect(
      operatorPathFindings(
        { operator: reached('anders.fluvo-check.test'), elsewhere: blocked },
        { operatorHost: HOST },
      ),
    ).toEqual(['Betreiber-Name kommt verändert beim Programm an']);
  });
});

describe('plaintextFindings', () => {
  const location = 'https://app.fluvo-check.test:8443/heute';

  it('bestanden: /api 403 ohne Weiterleitung, Seite 301 auf HTTPS', () => {
    expect(
      plaintextFindings(
        {
          api: { status: 403, headers: {}, body: 'Forbidden' },
          page: { status: 301, headers: { location } },
        },
        { pageLocation: location },
      ),
    ).toEqual([]);
  });

  it('eine Umleitung von /api ist ein Befund, auch wenn das Programm nicht erreicht wird', () => {
    expect(
      plaintextFindings(
        {
          api: { status: 301, headers: { location: 'https://x/api' }, body: '' },
          page: { status: 301, headers: { location } },
        },
        { pageLocation: location },
      ),
    ).toEqual(['/api ohne HTTPS: Status 301', '/api ohne HTTPS wird umgeleitet']);
  });
});

describe('logFindings', () => {
  it('nennt nur die Namen gefundener Werte, nie die Werte', () => {
    const findings = logFindings('error: dial 10.154.0.50 failed', {
      'Adresse a': '10.154.0.50',
      Rechnername: 'app.fluvo-check.test',
    });
    expect(findings).toEqual(['Protokoll des Türstehers enthält Adresse a']);
    expect(findings.join()).not.toContain('10.154.0.50');
  });
});
