import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SERVER_NETWORKS,
  daemonJsonFindings,
  deployFiles,
  journaldFindings,
  legacyNameFindings,
  secretsExampleFindings,
} from './server-check.mjs';
import { pgHbaFindings } from './pg-hba-check.mjs';
import { serverTraefikFindings } from './proxy-routes-check.mjs';
import { expectOnly, naming } from './findings.test-support.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

// true: `logging:` steht genau einmal bei jedem der genannten Dienste und sonst nirgends, immer genau `driver: none`.
function loggingOffOnlyIn(text, services) {
  const lines = text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line));
  const logging = lines.flatMap((line, index) => (/^\s*logging\s*:/.test(line) ? [index] : []));
  if (logging.length !== services.length) return false;
  return services.every((service) => {
    const start = lines.indexOf(`  ${service}:`);
    if (start === -1) return false;
    const after = lines.slice(start + 1).findIndex((line) => /^ {0,2}\S/.test(line));
    const end = after === -1 ? lines.length : start + 1 + after;
    const at = logging.find((index) => index > start && index < end);
    if (at === undefined) return false;
    // Der Block von `logging:` reicht bis zum nächsten Schlüssel auf derselben oder einer höheren Ebene.
    const rest = lines.slice(at + 1, end).findIndex((line) => /^ {0,4}\S/.test(line));
    const block = lines
      .slice(at, rest === -1 ? end : at + 1 + rest)
      .map((line) => line.trimEnd())
      .filter((line) => line !== '');
    const none = String.raw`driver:\s*(?:none|'none'|"none")`;
    const inline = new RegExp(String.raw`^ {4}logging:\s*\{\s*${none}\s*\}$`);
    const nested = new RegExp(String.raw`^ {6}${none}$`);
    return block.length === 1
      ? inline.test(block[0])
      : block.length === 2 && block[0] === '    logging:' && nested.test(block[1]);
  });
}

const SUBNETS = {
  public: '10.157.0.0/24',
  edge: '10.157.1.0/24',
  database: '10.157.2.0/24',
  backup: '10.157.3.0/24',
  probe: '10.157.4.0/24',
  'backup-egress': '10.157.5.0/24',
  migrate: '10.157.6.0/24',
};

describe('pgHbaFindings', () => {
  // Jede Rolle nur aus ihrem eigenen Netz; die Betreiber-Skripte im Umbau-Netz lesen zusätzlich als
  // Laufzeitrolle (withTenant), deshalb fluvo_app auch aus migrate.
  const ALLOW = [
    'local   all   postgres                       peer',
    'host    all   fluvo_app        10.157.2.0/24 scram-sha-256',
    'host    all   fluvo_app        10.157.6.0/24 scram-sha-256',
    'host    all   fluvo_migrator   10.157.6.0/24 scram-sha-256',
    'host    all   fluvo_backup     10.157.3.0/24 scram-sha-256',
    'host    fluvo fluvo_operator   10.157.2.0/24 scram-sha-256',
  ];
  const REJECT = [
    'host    all   all              0.0.0.0/0     reject',
    'host    all   all              ::/0          reject',
    'local   all   all                            reject',
  ];
  const hba = (allow = ALLOW, reject = REJECT) =>
    ['# Zugang zur Datenbank (erfunden)', '', ...allow, '', ...reject, ''].join('\n');
  const replaced = (from, to) => hba(ALLOW.map((line) => line.replace(from, to)));
  const fromAddress = (role, address) =>
    hba(
      ALLOW.map((line) => (line.includes(` ${role} `) ? line.replace(/\S+\/\d+/, address) : line)),
    );

  it('gute Datei ergibt keinen Befund', () => {
    expect(pgHbaFindings(hba(), SUBNETS)).toEqual([]);
  });

  it('nimmt hostssl genauso an wie host (TLS zur Datenbank bleibt möglich)', () => {
    expect(
      pgHbaFindings(hba(ALLOW.map((line) => line.replace(/^host /, 'hostssl'))), SUBNETS),
    ).toEqual([]);
  });

  it.each(['trust', 'md5', 'password'])('meldet das Verfahren %s', (method) => {
    expectOnly(pgHbaFindings(replaced(/scram-sha-256$/, method), SUBNETS), method);
    expectOnly(pgHbaFindings(replaced(/peer$/, method), SUBNETS), method);
  });

  it('meldet fluvo_app aus einem anderen Netz als database oder migrate', () => {
    expectOnly(pgHbaFindings(fromAddress('fluvo_app', '10.157.3.0/24'), SUBNETS), 'fluvo_app');
    expectOnly(pgHbaFindings(fromAddress('fluvo_app', '10.157.2.7/32'), SUBNETS), 'fluvo_app');
  });

  it('meldet fluvo_migrator aus einem anderen Netz als migrate, auch aus dem des Programms', () => {
    expectOnly(
      pgHbaFindings(fromAddress('fluvo_migrator', '0.0.0.0/0'), SUBNETS),
      'fluvo_migrator',
    );
    expectOnly(
      pgHbaFindings(fromAddress('fluvo_migrator', '10.157.2.0/24'), SUBNETS),
      'fluvo_migrator',
    );
    const both = hba([...ALLOW, 'host    all   fluvo_migrator   10.157.2.0/24 scram-sha-256']);
    expectOnly(pgHbaFindings(both, SUBNETS), 'fluvo_migrator');
  });

  it('meldet fluvo_app ohne Zeile für das Netz database oder migrate', () => {
    for (const subnet of ['10.157.2.0/24', '10.157.6.0/24']) {
      const allow = ALLOW.filter(
        (line) => !(line.includes(' fluvo_app ') && line.includes(subnet)),
      );
      expectOnly(pgHbaFindings(hba(allow), SUBNETS), 'fluvo_app');
    }
  });

  it('meldet fluvo_backup aus einem anderen Netz als backup', () => {
    expectOnly(
      pgHbaFindings(fromAddress('fluvo_backup', '10.157.2.0/24'), SUBNETS),
      'fluvo_backup',
    );
  });

  // Die Betreiber-Rolle nur aus dem Netz des Programms (ADR 0071 Punkt 1): weder Wartung noch Sicherung, Probe
  // oder Türsteher bekommen einen zweiten Zugangsweg.
  it.each(['10.157.6.0/24', '10.157.3.0/24', '10.157.4.0/24', '10.157.1.0/24', '0.0.0.0/0'])(
    'meldet fluvo_operator aus %s statt aus dem Netz database',
    (address) => {
      expectOnly(pgHbaFindings(fromAddress('fluvo_operator', address), SUBNETS), 'fluvo_operator');
    },
  );

  it('meldet eine zweite Zeile für fluvo_operator aus dem Netz der Wartung', () => {
    const both = hba([...ALLOW, 'host    fluvo fluvo_operator   10.157.6.0/24 scram-sha-256']);
    expectOnly(pgHbaFindings(both, SUBNETS), 'fluvo_operator');
  });

  // Die Betreiber-Rolle braucht nur die Datenbank der Anwendung; mit `all` erreichte sie auch `postgres` und
  // jede später angelegte Datenbank.
  it.each(['all', 'postgres', 'fluvo,postgres', 'sameuser', 'template1'])(
    'meldet fluvo_operator mit der Datenbank %s statt fluvo',
    (database) => {
      const allow = ALLOW.map((line) =>
        line.includes(' fluvo_operator ') ? line.replace(' fluvo ', ` ${database} `) : line,
      );
      expectOnly(pgHbaFindings(hba(allow), SUBNETS), 'fluvo_operator.*Datenbank');
    },
  );

  it.each(['fluvo_app', 'fluvo_migrator', 'fluvo_backup', 'fluvo_operator'])(
    'meldet die fehlende Zeile für %s',
    (role) => {
      expectOnly(pgHbaFindings(hba(ALLOW.filter((line) => !line.includes(role))), SUBNETS), role);
    },
  );

  it('meldet postgres über das Netz', () => {
    const allow = [...ALLOW, 'host    all   postgres         10.157.2.0/24 scram-sha-256'];
    expectOnly(pgHbaFindings(hba(allow), SUBNETS), '\\bpostgres\\b');
  });

  it('meldet local für eine andere Rolle als postgres', () => {
    const allow = [...ALLOW, 'local   all   fluvo_app                      scram-sha-256'];
    expectOnly(pgHbaFindings(hba(allow), SUBNETS), 'local');
  });

  it('meldet Zeilen, die eine Rolle ohne Namen oder mehrere Rollen zulassen', () => {
    for (const line of [
      'host    all   all              10.157.2.0/24 scram-sha-256',
      'host    all   fluvo_app,fluvo_backup 10.157.2.0/24 scram-sha-256',
      'host    all   +fluvo_readers   10.157.2.0/24 scram-sha-256',
      'host    all   @roles.txt       10.157.2.0/24 scram-sha-256',
    ]) {
      expect(pgHbaFindings(hba([...ALLOW, line]), SUBNETS)).not.toEqual([]);
    }
  });

  it('meldet eingebundene weitere Dateien', () => {
    expectOnly(pgHbaFindings(`include /etc/postgresql/more.conf\n${hba()}`, SUBNETS), 'include');
    expectOnly(pgHbaFindings(`include_dir conf.d\n${hba()}`, SUBNETS), 'include');
  });

  it.each([
    ['IPv4', 0],
    ['IPv6', 1],
    ['local', 2],
  ])('meldet die fehlende Ablehnung am Ende (%s)', (_label, index) => {
    expectOnly(
      pgHbaFindings(
        hba(
          ALLOW,
          REJECT.filter((_, i) => i !== index),
        ),
        SUBNETS,
      ),
      'reject',
    );
  });

  it('meldet eine erlaubende Zeile nach den Ablehnungen', () => {
    const text = `${hba()}host    all   fluvo_app        10.157.2.0/24 scram-sha-256\n`;
    expect(pgHbaFindings(text, SUBNETS)).not.toEqual([]);
  });

  it('meldet Subnetze, die nicht zur Compose-Datei passen', () => {
    expectOnly(
      pgHbaFindings(hba(), { ...SUBNETS, database: '10.157.20.0/24' }),
      'fluvo_(app|migrator|operator)',
    );
    expectOnly(pgHbaFindings(hba(), { ...SUBNETS, backup: '10.157.30.0/24' }), 'fluvo_backup');
    expectOnly(
      pgHbaFindings(hba(), { ...SUBNETS, migrate: '10.157.60.0/24' }),
      'fluvo_(app|migrator)',
    );
  });
});

describe('serverTraefikFindings', () => {
  const SHARED = [
    '# geteilte Einstellungen (erfunden)',
    'global:',
    '  checkNewVersion: false',
    '  sendAnonymousUsage: false',
    'log:',
    '  level: ERROR',
    'entryPoints:',
    '  web:',
    "    address: ':8080'",
    '  websecure:',
    "    address: ':8443'",
    'providers:',
    '  file:',
    '    directory: /etc/traefik/dynamic',
    '    watch: false',
    '',
  ].join('\n');
  const RESOLVER = [
    'certificatesResolvers:',
    '  letsencrypt:',
    '    acme:',
    '      storage: /acme/acme.json',
    '      httpChallenge:',
    '        entryPoint: web',
    '',
  ].join('\n');
  const server = (shared = SHARED, resolver = RESOLVER) => `${shared}\n${resolver}`;

  it('geteilte Datei plus Zertifikatsstelle ergibt keinen Befund', () => {
    expect(serverTraefikFindings(server(), SHARED)).toEqual([]);
  });

  it('Kommentare zählen nicht als Abweichung', () => {
    const own = `# Türsteher auf dem Server (erfunden)\n${SHARED.replace(/^#.*\n/, '')}`;
    expect(serverTraefikFindings(server(own), SHARED)).toEqual([]);
  });

  it('meldet die fehlende Zertifikatsstelle', () => {
    expectOnly(serverTraefikFindings(SHARED, SHARED), 'certificatesResolvers');
  });

  it('meldet eine Prüfung der Zertifikatsstelle außerhalb von web oder ohne HTTP', () => {
    expect(
      serverTraefikFindings(
        server(SHARED, RESOLVER.replace('entryPoint: web', 'entryPoint: websecure')),
        SHARED,
      ),
    ).not.toEqual([]);
    expect(
      serverTraefikFindings(
        server(
          SHARED,
          RESOLVER.replace(
            '      httpChallenge:\n        entryPoint: web\n',
            '      tlsChallenge: true\n',
          ),
        ),
        SHARED,
      ),
    ).not.toEqual([]);
    expect(
      serverTraefikFindings(
        server(SHARED, `${RESOLVER}      dnsChallenge:\n        provider: erfunden\n`),
        SHARED,
      ),
    ).not.toEqual([]);
  });

  it('meldet eine Ablage der Zertifikate außerhalb von /acme', () => {
    expectOnly(
      serverTraefikFindings(
        server(SHARED, RESOLVER.replace('/acme/acme.json', '/etc/traefik/acme.json')),
        SHARED,
      ),
      'storage|/acme',
    );
  });

  it('meldet eine Mail-Adresse an der Zertifikatsstelle', () => {
    expectOnly(
      serverTraefikFindings(
        server(
          SHARED,
          RESOLVER.replace('    acme:\n', '    acme:\n      email: betrieb@fluvo.test\n'),
        ),
        SHARED,
      ),
      'mail',
    );
  });

  it('meldet einen zusätzlichen Abschnitt neben der Zertifikatsstelle', () => {
    expectOnly(
      serverTraefikFindings(
        server(SHARED, `${RESOLVER}serversTransport:\n  insecureSkipVerify: true\n`),
        SHARED,
      ),
      'serversTransport',
    );
  });

  it('meldet eine Abweichung von der geteilten Datei', () => {
    expect(serverTraefikFindings(server(SHARED.replace("':8080'", "':80'")), SHARED)).not.toEqual(
      [],
    );
    expect(
      serverTraefikFindings(
        server(SHARED.replace('    watch: false\n', '    watch: true\n')),
        SHARED,
      ),
    ).not.toEqual([]);
  });

  it('wendet die Pflichten der geteilten Datei auch hier an', () => {
    expect(
      serverTraefikFindings(server(`${SHARED}accessLog:\n  filePath: /tmp/a\n`), SHARED),
    ).toEqual(expect.arrayContaining(['verbotener Eintrag: accessLog']));
    expect(
      serverTraefikFindings(server(SHARED.replace('  level: ERROR', '  level: DEBUG')), SHARED),
    ).toEqual(expect.arrayContaining(['Protokoll nicht auf Stufe Fehler']));
  });
});

describe('daemonJsonFindings', () => {
  const GOOD = {
    'userland-proxy': false,
    ip6tables: true,
    'log-driver': 'journald',
    'live-restore': false,
    'no-new-privileges': true,
  };
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

  it('gute Datei ergibt keinen Befund', () => {
    expect(daemonJsonFindings(json(GOOD))).toEqual([]);
  });

  it.each(Object.keys(GOOD))('meldet den fehlenden Pflichtwert %s', (key) => {
    const { [key]: _removed, ...rest } = GOOD;
    expectOnly(daemonJsonFindings(json(rest)), key);
  });

  it.each([
    ['userland-proxy', true],
    ['ip6tables', false],
    ['log-driver', 'json-file'],
    ['live-restore', true],
    ['no-new-privileges', false],
    ['no-new-privileges', 'true'],
  ])('meldet %s mit dem Wert %s', (key, value) => {
    expectOnly(daemonJsonFindings(json({ ...GOOD, [key]: value })), key);
  });

  it('meldet eine Datei, die kein JSON-Objekt ist', () => {
    expect(daemonJsonFindings('{ "log-driver": journald }')).not.toEqual([]);
    expect(daemonJsonFindings('[]')).not.toEqual([]);
  });
});

describe('journaldFindings', () => {
  const GOOD = [
    '# Aufbewahrung der Protokolle (erfunden)',
    '[Journal]',
    'Storage=persistent',
    'SystemMaxUse=2G',
    'MaxRetentionSec=14day',
    '',
  ].join('\n');

  it('gute Datei ergibt keinen Befund', () => {
    expect(journaldFindings(GOOD)).toEqual([]);
  });

  it.each([
    ['fehlt', ''],
    ['ist 0 (keine Grenze)', 'MaxRetentionSec=0'],
    ['ist leer', 'MaxRetentionSec='],
    ['ist auskommentiert', '#MaxRetentionSec=14day'],
  ])('meldet MaxRetentionSec, wenn es %s', (_label, line) => {
    expectOnly(journaldFindings(GOOD.replace('MaxRetentionSec=14day', line)), 'MaxRetentionSec');
  });

  it.each([
    ['fehlt', ''],
    ['ist leer', 'SystemMaxUse='],
  ])('meldet SystemMaxUse, wenn es %s', (_label, line) => {
    expectOnly(journaldFindings(GOOD.replace('SystemMaxUse=2G', line)), 'SystemMaxUse');
  });

  it('meldet eine flüchtige Ablage', () => {
    expectOnly(journaldFindings(GOOD.replace('Storage=persistent', 'Storage=volatile')), 'Storage');
  });

  it('meldet Werte außerhalb des Abschnitts [Journal]', () => {
    expect(journaldFindings(GOOD.replace('[Journal]', ''))).not.toEqual([]);
    expect(journaldFindings(GOOD.replace('[Journal]', '[Upload]'))).not.toEqual([]);
  });
});

describe('secretsExampleFindings', () => {
  const GOOD = {
    'app.env':
      '# Programm (nur Namen)\nFLOVU_APP_PASSWORD=\nFLOVU_ERROR_REPORT_URL=\nFLOVU_OPERATOR_PASSWORD=\nFLOVU_OPERATOR_TOTP_KEY=\n',
    'db.env':
      'POSTGRES_PASSWORD=\nFLOVU_APP_PASSWORD=\nFLOVU_MIGRATOR_PASSWORD=\nFLOVU_BACKUP_PASSWORD=\nFLOVU_OPERATOR_PASSWORD=\n',
    'ops.env': 'FLOVU_MIGRATOR_PASSWORD=\nFLOVU_APP_PASSWORD=\n',
    'backup.env':
      'FLOVU_BACKUP_DB_PASSWORD=\nFLOVU_BACKUP_PROBE_PASSWORD=\nFLOVU_BACKUP_AGE_RECIPIENT=\nFLOVU_BACKUP_S3_SECRET_ACCESS_KEY=\n',
    'backup-probe.env': 'POSTGRES_PASSWORD=\nFLOVU_APP_PASSWORD=\nFLOVU_MIGRATOR_PASSWORD=\n',
  };

  it('gute Beispiel-Dateien ergeben keinen Befund', () => {
    expect(secretsExampleFindings(GOOD)).toEqual([]);
  });

  it.each(Object.keys(GOOD))('meldet die fehlende Datei %s', (file) => {
    const { [file]: _removed, ...rest } = GOOD;
    expectOnly(secretsExampleFindings(rest), file.replace('.', '\\.'));
  });

  it('meldet einen Wert in einer Beispiel-Datei, ohne ihn zu nennen', () => {
    const findings = secretsExampleFindings({
      ...GOOD,
      'db.env': GOOD['db.env'].replace(
        'POSTGRES_PASSWORD=',
        'POSTGRES_PASSWORD=erfunden-geheim-42',
      ),
    });
    expectOnly(findings, 'db\\.env', 'POSTGRES_PASSWORD');
    expect(findings.join('\n')).not.toContain('erfunden-geheim-42');
  });

  it.each([
    'FLOVU_MIGRATOR_USER',
    'FLOVU_MIGRATOR_PASSWORD',
    'POSTGRES_PASSWORD',
    'FLOVU_BACKUP_PASSWORD',
    'FLOVU_BACKUP_DB_PASSWORD',
    'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
    'FLOVU_OPERATOR_KEY',
  ])('meldet %s in der Datei des Programms', (name) => {
    expectOnly(
      secretsExampleFindings({ ...GOOD, 'app.env': `${GOOD['app.env']}${name}=\n` }),
      'app\\.env',
      name,
    );
  });

  // Der Schlüssel des zweiten Faktors liegt nur beim Programm, das Rollen-Passwort nur bei Programm und Datenbank
  // (ADR 0071 Punkt 7).
  it.each([
    ['ops.env', 'FLOVU_OPERATOR_TOTP_KEY'],
    ['backup.env', 'FLOVU_OPERATOR_TOTP_KEY'],
    ['backup-probe.env', 'FLOVU_OPERATOR_TOTP_KEY'],
    ['db.env', 'FLOVU_OPERATOR_TOTP_KEY'],
    ['ops.env', 'FLOVU_OPERATOR_PASSWORD'],
    ['backup.env', 'FLOVU_OPERATOR_PASSWORD'],
    ['backup-probe.env', 'FLOVU_OPERATOR_PASSWORD'],
    ['ops.env', 'FLOVU_OPERATOR_USER'],
    ['backup.env', 'FLOVU_OPERATOR_USER'],
  ])('meldet in %s den Betreiber-Zugang %s', (file, name) => {
    expectOnly(
      secretsExampleFindings({ ...GOOD, [file]: `${GOOD[file]}${name}=\n` }),
      file.replaceAll('.', '\\.'),
      name,
    );
  });
});

describe('Dateien der Server-Aufstellung im Repo', () => {
  const subnets = Object.fromEntries(
    Object.entries(SERVER_NETWORKS).map(([name, { subnet }]) => [name, subnet]),
  );

  it('pg_hba.conf passt zum Netzplan', () => {
    expect(pgHbaFindings(read('deploy', 'server', 'postgres', 'pg_hba.conf'), subnets)).toEqual([]);
  });

  it('Türsteher des Servers: geteilte Datei plus nur die Zertifikatsstelle', () => {
    expect(
      serverTraefikFindings(
        read('deploy', 'server', 'proxy', 'traefik.yml'),
        read('deploy', 'proxy', 'traefik.yml'),
      ),
    ).toEqual([]);
  });

  it('Docker-Dienst und Protokoll-Aufbewahrung des Servers', () => {
    expect(daemonJsonFindings(read('deploy', 'server', 'host', 'daemon.json'))).toEqual([]);
    expect(journaldFindings(read('deploy', 'server', 'host', 'journald-fluvo.conf'))).toEqual([]);
  });

  it('Beispiel-Geheimnisdateien: nur Namen, Programm ohne fremde Zugänge', () => {
    const dir = join(ROOT, 'deploy', 'server', 'secrets.example');
    const files = Object.fromEntries(
      readdirSync(dir)
        .filter((file) => file.endsWith('.env'))
        .map((file) => [file, readFileSync(join(dir, file), 'utf8')]),
    );
    expect(secretsExampleFindings(files)).toEqual([]);
  });

  // Zwei Dienste schalten ihr Protokoll ab: der Betreiber-Container, weil seine Ausgabe Einladungs-Links und
  // Drucker-Schlüssel tragen kann (ADR 0057), und der Dienst zum Öffnen einer Sicherung, weil seine Ausgabe ihr
  // Klartext ist. Alle anderen Dienste behalten die Einstellung des Docker-Dienstes.
  it('Compose-Datei: Protokoll nur beim Betreiber-Container und beim Öffnen abgeschaltet', () => {
    const compose = read('deploy', 'server', 'compose.yml');
    expect(loggingOffOnlyIn(compose, ['backup-open', 'ops'])).toBe(true);
  });

  it('Prüfung des Protokoll-Blocks: unter logging von ops steht genau driver: none', () => {
    const compose = (logging) =>
      [
        'services:',
        '  app:',
        '    image: x',
        '  ops:',
        '    image: y',
        ...logging,
        '    networks:',
        '      migrate: {}',
        '',
      ].join('\n');
    expect(loggingOffOnlyIn(compose(['    logging:', '      driver: none']), ['ops'])).toBe(true);
    expect(loggingOffOnlyIn(compose(['    logging: { driver: none }']), ['ops'])).toBe(true);
    expect(loggingOffOnlyIn(compose(['    logging:', "      driver: 'none'"]), ['ops'])).toBe(true);
    // Beim falschen Dienst oder bei einem zu viel.
    expect(loggingOffOnlyIn(compose(['    logging: { driver: none }']), ['app'])).toBe(false);
    expect(loggingOffOnlyIn(compose(['    logging: { driver: none }']), ['app', 'ops'])).toBe(
      false,
    );
    for (const logging of [
      ['    logging:', '      driver: none', '      options:', '        max-size: 1m'],
      ['    logging:', '      options:', '        max-size: 1m', '      driver: none'],
      ['    logging: { driver: none, options: { max-size: 1m } }'],
      ['    logging:', '      driver: json-file'],
      ['    logging:'],
      [],
    ]) {
      expect(loggingOffOnlyIn(compose(logging), ['ops']), logging.join(' | ')).toBe(false);
    }
  });

  it('Compose-Datei ohne Docker-Socket', () => {
    const plain = read('deploy', 'server', 'compose.yml')
      .split(/\r?\n/)
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    expect(plain).not.toMatch(/docker\.sock/);
  });

  it('kein alter Einstellungsname in deploy/', () => {
    expect(legacyNameFindings(deployFiles(ROOT))).toEqual([]);
  });
});

describe('legacyNameFindings', () => {
  // Compose liest Einstellungen aus der Umgebung des Rechners, der Türsteher aus seinem Template — dort
  // sieht keine Startsperre hin. Ein alter Name in deploy/ fiele still auf die Vorgabe zurück (ADR 0063).
  it('meldet einen alten Namen im Türsteher-Template und in Compose, mit dem neuen Namen', () => {
    const findings = legacyNameFindings({
      'deploy/proxy/dynamic/fluvo.yml': `stsSeconds: '{{ env "FLUVO_HSTS_SECONDS" | default "86400" }}'`,
      'deploy/server/compose.yml': 'image: ${FLUVO_APP_IMAGE:?fehlt}\nname: fluvo\n',
    });
    expect(findings).toEqual([
      naming('deploy/proxy/dynamic/fluvo\\.yml', 'FLUVO_HSTS_SECONDS', 'FLOVU_HSTS_SECONDS'),
      naming('deploy/server/compose\\.yml', 'FLUVO_APP_IMAGE', 'FLOVU_APP_IMAGE'),
    ]);
  });

  it('lässt neue Namen, gespeicherte Namen wie fluvo_app und Namen außerhalb der Liste stehen', () => {
    expect(
      legacyNameFindings({
        'deploy/server/compose.yml': 'FLOVU_HOST: 0.0.0.0\nuser: fluvo_app\nFLUVO_UNRELATED: x\n',
      }),
    ).toEqual([]);
  });

  it('liest jede Datei unter deploy/ mit ihrem Pfad', () => {
    const files = deployFiles(ROOT);
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(['deploy/proxy/dynamic/fluvo.yml', 'deploy/server/compose.yml']),
    );
  });
});
