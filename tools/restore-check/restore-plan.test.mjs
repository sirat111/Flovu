import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TENANTS_COLUMN_PRIVILEGES } from '../pilot-db/pilot-db.mjs';
import {
  ageIdentityFrom,
  assertOwnProject,
  backupNameFromLog,
  catalogueFindings,
  cleanupSteps,
  digestFindings,
  openServiceFindings,
  ownershipFindings,
  parseDigests,
  parseRowCounts,
  parseSchemaObjects,
  schemaObjectFindings,
  projectNames,
  redactor,
  registerDecryptArgs,
  restoreOverrideYaml,
  restorePipeline,
  restoreShellLine,
  rowCountFindings,
  tenantContextFindings,
} from './restore-plan.mjs';

// Wie `docker compose config --format json` die Dienste des Servers liefert, auf das Nötige gekürzt.
const CONFIG = {
  services: {
    db: {
      user: '999:999',
      tmpfs: ['/tmp', '/var/run/postgresql'],
      volumes: [
        { type: 'volume', source: 'pgdata', target: '/var/lib/postgresql/data' },
        {
          type: 'bind',
          source: '/srv/deploy/server/postgres/pg_hba.conf',
          target: '/etc/postgresql/pg_hba.conf',
          read_only: true,
        },
      ],
    },
    backup: {
      user: '999:999',
      tmpfs: ['/tmp'],
      volumes: [{ type: 'volume', source: 'backup-spool', target: '/backups' }],
    },
    'backup-probe': { user: '999:999', tmpfs: ['/tmp'] },
  },
};

// Ein erkennbar unechter Schlüssel in der Form, die age-keygen schreibt.
const IDENTITY = `AGE-SECRET-KEY-1${'Q'.repeat(58)}`;
const RECIPIENT = `age1${'q'.repeat(58)}`;
const NAME = ['fluvo-fluvo-20261119T101500Z', 'dump', 'age'].join('.');

const doc = (file) => readFileSync(new URL(`../../docs/${file}`, import.meta.url), 'utf8');

describe('projectNames', () => {
  it('gibt altem und neuem Server je einen eigenen Namen, nie den des Servers', () => {
    const names = projectNames('a1b2c3d4');
    expect(names.old).not.toBe(names.new);
    for (const name of [names.old, names.new]) {
      expect(name).toMatch(/^fluvo-restore-check-a1b2c3d4-/);
      expect(() => assertOwnProject(name)).not.toThrow();
    }
    expect(names.volume).toMatch(/^fluvo-restore-check-a1b2c3d4-/);
  });

  it('lehnt einen ungültigen Zufallsteil ab', () => {
    expect(() => projectNames('A B')).toThrow();
    expect(() => projectNames('')).toThrow();
  });
});

describe('assertOwnProject', () => {
  it('lässt kein fremdes Projekt zu — weder den Server noch die Entwicklungs-Datenbank', () => {
    for (const name of ['fluvo', 'fluvo-server-check-1234', '', 'fluvo-restore-check-', '-x']) {
      expect(() => assertOwnProject(name)).toThrow();
    }
  });
});

describe('restoreOverrideYaml', () => {
  const yaml = restoreOverrideYaml(CONFIG, 'fluvo-restore-check-a1b2c3d4-spool');

  it('legt das Datenverzeichnis der Datenbank in den Arbeitsspeicher', () => {
    expect(yaml).toContain('  db:\n');
    expect(yaml).toContain('"/var/lib/postgresql/data:size=1g,uid=999,gid=999,mode=0700"');
    // Die übrigen Einbindungen bleiben, nur das benannte Volume fällt weg.
    expect(yaml).toContain('/etc/postgresql/pg_hba.conf');
    expect(yaml).toContain('  pgdata: !reset null\n');
  });

  it('teilt den Sicherungsordner als vorab angelegtes Volume zwischen beiden Servern', () => {
    expect(yaml).toContain(
      '  backup-spool:\n    name: "fluvo-restore-check-a1b2c3d4-spool"\n    external: true\n',
    );
    // Der Dienst backup behält seine Einbindung von backup-spool unverändert.
    expect(yaml).not.toMatch(/^ {2}backup:\n/m);
  });

  it('lehnt einen fremden Volume-Namen ab', () => {
    expect(() => restoreOverrideYaml(CONFIG, 'pgdata')).toThrow();
    expect(() => restoreOverrideYaml(CONFIG, 'fluvo-restore-check-x"\nexternal: false')).toThrow();
  });
});

describe('restorePipeline', () => {
  it('öffnet ohne abhängige Dienste und spielt als Superuser im Datenbank-Container zurück', () => {
    expect(restorePipeline(NAME)).toEqual({
      decrypt: ['run', '--rm', '--no-deps', '-T', 'backup-open', 'decrypt', NAME],
      restore: [
        'exec',
        '-T',
        '-e',
        'PGOPTIONS=-c log_min_messages=panic',
        'db',
        'pg_restore',
        '-U',
        'postgres',
        '-d',
        'fluvo',
        '--single-transaction',
        '--exit-on-error',
      ],
    });
  });

  it('nimmt nur einen Sicherungsnamen an, nichts, was Docker als Option oder Pfad läse', () => {
    for (const bad of [
      '',
      '--help',
      `../${NAME}`,
      `/backups/${NAME}`,
      ['fluvo-fluvo-20261119T101500Z', 'dump'].join('.'),
      `${NAME}.partial`,
    ]) {
      expect(() => restorePipeline(bad)).toThrow();
    }
  });
});

describe('restoreShellLine', () => {
  it('ist genau die Zeile aus beiden Befehlen, mit Platzhalter statt Namen', () => {
    expect(restoreShellLine()).toBe(
      'docker compose run --rm --no-deps -T backup-open decrypt <name> ' +
        "| docker compose exec -T -e 'PGOPTIONS=-c log_min_messages=panic' db " +
        'pg_restore -U postgres -d fluvo --single-transaction --exit-on-error',
    );
  });

  // Die Anleitungen tragen dieselbe Zeile wie die Probe; nur die Abkürzung für `docker compose` und der Platzhalter
  // des Namens sind dort andere.
  it('steht so in der Ernstfall-Anleitung und in der Betriebs-Doku', () => {
    const guide = (dc, name) =>
      restoreShellLine().replaceAll('docker compose', dc).replace('<name>', name);
    expect(doc('betrieb-ernstfall.md')).toContain(guide('$dc', '$n'));
    expect(doc('entwicklung.md')).toContain(guide('<dc>', '<name>'));
  });
});

describe('registerDecryptArgs', () => {
  it('öffnet das Löschregister im selben Dienst ohne Protokoll und Netz, wie die Anleitung es nennt', () => {
    expect(registerDecryptArgs()).toEqual([
      'run',
      '--rm',
      '--no-deps',
      '-T',
      'backup-open',
      'register-decrypt',
    ]);
    expect(doc('betrieb-ernstfall.md')).toContain(`$dc ${registerDecryptArgs().join(' ')} |`);
  });

  it('kein Befehl der Anleitungen öffnet noch im Dienst mit Protokoll', () => {
    for (const file of ['betrieb-ernstfall.md', 'entwicklung.md']) {
      expect(doc(file), file).not.toMatch(/\bbackup (?:register-)?decrypt\b/);
    }
  });
});

describe('openServiceFindings', () => {
  const good = {
    HostConfig: { LogConfig: { Type: 'none' }, NetworkMode: 'none' },
    Mounts: [{ Destination: '/backups', RW: false }],
  };
  it('nimmt einen Container ohne Protokoll, ohne Netz und mit nur lesbarem Ordner an', () => {
    expect(openServiceFindings(good)).toEqual([]);
  });

  it('meldet Protokoll, Netz und beschreibbaren Ordner einzeln', () => {
    const withHost = (host) => ({ ...good, HostConfig: { ...good.HostConfig, ...host } });
    expect(openServiceFindings(withHost({ LogConfig: { Type: 'json-file' } }))).toEqual([
      expect.stringMatching(/Protokoll/),
    ]);
    expect(openServiceFindings(withHost({ NetworkMode: 'bridge' }))).toEqual([
      expect.stringMatching(/Netz/),
    ]);
    expect(
      openServiceFindings({ ...good, Mounts: [{ Destination: '/backups', RW: true }] }),
    ).toEqual([expect.stringMatching(/lesbar/)]);
    expect(openServiceFindings(undefined)).toHaveLength(3);
  });
});

describe('ageIdentityFrom', () => {
  it('nimmt nur die Zeile mit dem privaten Schlüssel aus der Ausgabe von age-keygen', () => {
    const output = `# created: 2026-11-19T10:15:00Z\n# public key: ${RECIPIENT}\n${IDENTITY}\n`;
    expect(ageIdentityFrom(output)).toBe(IDENTITY);
  });

  it('liefert nichts, wenn kein vollständiger Schlüssel dabei ist', () => {
    expect(ageIdentityFrom(`# public key: ${RECIPIENT}\n`)).toBeUndefined();
    expect(ageIdentityFrom('AGE-SECRET-KEY-1ABC\n')).toBeUndefined();
  });
});

describe('redactor', () => {
  it('ersetzt jeden geheimen Wert und jeden privaten age-Schlüssel', () => {
    const redact = redactor({ appPassword: 'f00dfeedf00dfeed', identity: IDENTITY });
    const other = `AGE-SECRET-KEY-1${'Z'.repeat(58)}`;
    const text = redact(`pw f00dfeedf00dfeed key ${IDENTITY} other ${other} rest`);
    expect(text).toBe('pw ••• key ••• other ••• rest');
  });

  it('lässt Text ohne Geheimnis unverändert und übergeht leere Werte', () => {
    const redact = redactor({ empty: '', appPassword: 'f00dfeedf00dfeed' });
    expect(redact('nichts Geheimes')).toBe('nichts Geheimes');
  });
});

describe('backupNameFromLog', () => {
  const line = (event, fields = {}) =>
    JSON.stringify({ at: '2026-11-19T10:15:00.000Z', event, ...fields });

  it('liefert den Namen der gelungenen Sicherung aus dem Protokoll von once', () => {
    const log = [
      'Container fluvo-restore-check-x-db-1 Running',
      line('run_started', { name: NAME }),
      line('run_succeeded', { name: NAME, bytes: 1234, tables: 40, removed: 0 }),
    ].join('\n');
    expect(backupNameFromLog(log)).toBe(NAME);
  });

  it('liefert nichts ohne gelungenen Lauf oder bei einem ungültigen Namen', () => {
    expect(backupNameFromLog(line('run_started', { name: NAME }))).toBeUndefined();
    expect(backupNameFromLog(line('run_succeeded', { name: '../x' }))).toBeUndefined();
    expect(backupNameFromLog('kein JSON')).toBeUndefined();
  });
});

describe('parseRowCounts', () => {
  it('liest je Tabelle die Zahl der Zeilen', () => {
    const counts = parseRowCounts('drizzle.__drizzle_migrations|45\npublic.tenants|2\n');
    expect(counts).toEqual(
      new Map([
        ['drizzle.__drizzle_migrations', 45],
        ['public.tenants', 2],
      ]),
    );
  });

  it('wirft bei unerwarteter Ausgabe, statt still eine leere Liste zu liefern', () => {
    expect(() => parseRowCounts('public.tenants|zwei\n')).toThrow();
    expect(() => parseRowCounts('public.tenants\n')).toThrow();
    expect(() => parseRowCounts('public.tenants|2\npublic.tenants|3\n')).toThrow();
  });
});

describe('rowCountFindings', () => {
  const before = new Map([
    ['drizzle.__drizzle_migrations', 45],
    ['public.customers', 2],
    ['public.operator_billing_details', 1],
    ['public.operator_contract_versions', 1],
    ['public.order_events', 6],
    ['public.tenant_directory', 1],
    ['public.tenants', 2],
  ]);

  it('meldet nichts bei gleichen Zahlen in allen Tabellen', () => {
    expect(rowCountFindings(before, new Map(before))).toEqual([]);
  });

  it('meldet fehlende, zusätzliche und abweichende Tabellen beim Namen, ohne Werte', () => {
    const after = new Map([
      ['drizzle.__drizzle_migrations', 45],
      ['public.customers', 2],
      ['public.operator_contract_versions', 1],
      ['public.order_events', 5],
      ['public.tenant_directory', 1],
      ['public.extra', 0],
    ]);
    expect(rowCountFindings(before, after).sort()).toEqual(
      [
        'public.extra: nur in der zurückgespielten Datenbank',
        'public.operator_billing_details: fehlt in der zurückgespielten Datenbank',
        'public.order_events: 5 Zeilen statt 6',
        'public.tenants: fehlt in der zurückgespielten Datenbank',
      ].sort(),
    );
  });

  // Ohne eine Zeile im Original bewiese der Vergleich für diese Tabellen nichts: Null gleich null.
  it('verlangt Testdaten in mindestens zwei Restaurants samt Protokoll, dazu Verzeichnis, Rechnungsdaten, Vertrag und Kundeneinträge', () => {
    const thin = new Map([
      ['public.operator_billing_details', 0],
      ['public.order_events', 0],
      ['public.tenants', 1],
    ]);
    expect(rowCountFindings(thin, new Map(thin))).toEqual([
      'public.tenants: weniger als 2 Zeilen im Original',
      'public.order_events: weniger als 2 Zeilen im Original',
      'public.tenant_directory: weniger als 1 Zeilen im Original',
      'public.operator_billing_details: weniger als 1 Zeilen im Original',
      'public.operator_contract_versions: weniger als 1 Zeilen im Original',
      'public.customers: weniger als 2 Zeilen im Original',
    ]);
  });
});

describe('catalogueFindings', () => {
  const sound = {
    unsealed: 0,
    total: 40,
    privileged: false,
    superuserOwned: 0,
    appOwned: 0,
    orderEventsPrivileges: 'INSERT,SELECT',
    orderEventsColumnPrivileges: '',
    tenantsPrivileges: 'SELECT',
    tenantsColumnPrivileges: TENANTS_COLUMN_PRIVILEGES,
    unsealedNames: [],
  };

  it('meldet nichts bei erzwungener Zeilen-Sicherheit und schmalen Rechten', () => {
    expect(catalogueFindings(sound)).toEqual([]);
  });

  it('meldet jede Abweichung einzeln', () => {
    const findings = catalogueFindings({
      ...sound,
      unsealed: 1,
      unsealedNames: ['orders'],
      privileged: true,
      superuserOwned: 2,
      appOwned: 1,
      orderEventsPrivileges: 'DELETE,INSERT,SELECT',
      tenantsColumnPrivileges: 'name:UPDATE',
    });
    expect(findings).toEqual([
      'ohne FORCE ROW LEVEL SECURITY: orders',
      'fluvo_app hat Sonderrechte (Superuser oder BYPASSRLS)',
      '2 Objekte gehören einem Superuser',
      'fluvo_app besitzt 1 Objekte',
      'order_events: fluvo_app darf DELETE,INSERT,SELECT statt INSERT,SELECT',
      'tenants: fluvo_app darf SELECT und auf Spalten name:UPDATE',
    ]);
  });

  it('meldet eine Datenbank ohne fluvo-Tabellen', () => {
    expect(catalogueFindings({ ...sound, total: 0 })).toEqual(['keine fluvo-Tabellen']);
  });
});

describe('tenantContextFindings', () => {
  it('ist erfüllt, wenn das Lesen ohne Restaurant-Kontext scheitert', () => {
    expect(
      tenantContextFindings({ code: 0, stdout: '', stderr: 'NOTICE:  tenant_context_required\n' }),
    ).toEqual([]);
  });

  it('meldet ein gelungenes Lesen oder einen anderen Fehler', () => {
    const expected = ['Lesen ohne Restaurant-Kontext scheitert nicht wie erwartet (42704)'];
    expect(tenantContextFindings({ code: 0, stdout: '', stderr: '' })).toEqual(expected);
    expect(
      tenantContextFindings({ code: 3, stdout: '', stderr: 'ERROR:  read without tenant context' }),
    ).toEqual(expected);
  });
});

const MD5_A = 'a'.repeat(32);
const MD5_B = 'b'.repeat(32);

describe('parseDigests', () => {
  it('liest je Tabelle die Prüfsumme über den Inhalt', () => {
    expect(parseDigests(`public.tenants|${MD5_A}\npublic.order_events|${MD5_B}\n`)).toEqual(
      new Map([
        ['public.tenants', MD5_A],
        ['public.order_events', MD5_B],
      ]),
    );
  });

  it('wirft bei unerwarteter Ausgabe oder doppelter Tabelle', () => {
    expect(() => parseDigests('public.tenants|xyz\n')).toThrow();
    expect(() => parseDigests('public.tenants\n')).toThrow();
    expect(() => parseDigests(`public.tenants|${MD5_A}\npublic.tenants|${MD5_A}\n`)).toThrow();
  });
});

describe('digestFindings', () => {
  const before = new Map([
    ['public.order_events', MD5_A],
    ['public.tenants', MD5_B],
  ]);

  it('meldet nichts bei gleichem Inhalt', () => {
    expect(digestFindings(before, new Map(before))).toEqual([]);
  });

  it('nennt nur den Tabellennamen, nie die Prüfsumme oder Werte', () => {
    const after = new Map([
      ['public.order_events', MD5_A],
      ['public.tenants', MD5_A],
      ['public.extra', MD5_B],
    ]);
    const findings = digestFindings(before, after);
    expect(findings.sort()).toEqual(
      [
        'public.extra: nur in der zurückgespielten Datenbank',
        'public.tenants: Inhalt ungleich',
      ].sort(),
    );
    for (const finding of findings) {
      expect(finding).not.toContain(MD5_A);
      expect(finding).not.toContain(MD5_B);
    }
  });

  it('meldet eine fehlende Tabelle und eine leere Liste', () => {
    expect(digestFindings(before, new Map([['public.tenants', MD5_B]]))).toEqual([
      'public.order_events: fehlt in der zurückgespielten Datenbank',
    ]);
    expect(digestFindings(new Map(), new Map())).toEqual(['Prüfsummen-Abfrage lieferte nichts']);
  });
});

describe('parseSchemaObjects', () => {
  it('liest Sequenzen, Funktionen und Trigger mit Art, Name und Merkmalen', () => {
    const objects = parseSchemaObjects(
      [
        'sequence|public.ticket_no_seq|41|t',
        `function|public.touch()|fluvo_migrator|{fluvo_migrator=X/fluvo_migrator}|${MD5_A}`,
        'trigger|public.orders|orders_touch|public.touch()|O',
        '',
      ].join('\n'),
    );
    expect(objects).toEqual(
      new Map([
        ['sequence|public.ticket_no_seq', '41|t'],
        ['function|public.touch()', `fluvo_migrator|{fluvo_migrator=X/fluvo_migrator}|${MD5_A}`],
        ['trigger|public.orders|orders_touch', 'public.touch()|O'],
      ]),
    );
  });

  it('liefert eine leere Liste ohne solche Objekte', () => {
    expect(parseSchemaObjects('')).toEqual(new Map());
  });

  it('wirft bei unbekannter Art, fehlenden Feldern oder doppeltem Objekt', () => {
    expect(() => parseSchemaObjects('view|public.v|x\n')).toThrow();
    expect(() => parseSchemaObjects('sequence|public.s|1\n')).toThrow();
    expect(() => parseSchemaObjects('sequence|public.s|1|t\nsequence|public.s|2|t\n')).toThrow();
  });
});

describe('schemaObjectFindings', () => {
  const before = new Map([
    ['sequence|public.ticket_no_seq', '41|t'],
    ['trigger|public.orders|orders_touch', 'public.touch()|O'],
  ]);

  it('meldet nichts bei gleichen Objekten, auch wenn es keine gibt', () => {
    expect(schemaObjectFindings(before, new Map(before))).toEqual([]);
    expect(schemaObjectFindings(new Map(), new Map())).toEqual([]);
  });

  it('meldet verlorene, zusätzliche und abweichende Objekte nur beim Namen', () => {
    const after = new Map([
      ['sequence|public.ticket_no_seq', '1|f'],
      ['function|public.extra()', `postgres||${MD5_A}`],
    ]);
    const findings = schemaObjectFindings(before, after);
    expect(findings.sort()).toEqual(
      [
        'function public.extra(): nur in der zurückgespielten Datenbank',
        'sequence public.ticket_no_seq: weicht ab',
        'trigger public.orders|orders_touch: fehlt in der zurückgespielten Datenbank',
      ].sort(),
    );
    expect(findings.join('\n')).not.toMatch(/41|1\|f|postgres/);
  });
});

describe('ownershipFindings', () => {
  it('meldet nichts bei gleichen Zeilen', () => {
    const lines = ['orders|r|fluvo_migrator|{…}', 'tenants|policies|1'];
    expect(ownershipFindings(lines, [...lines])).toEqual([]);
  });

  it('nennt die abweichenden Objekte nur beim Namen', () => {
    expect(
      ownershipFindings(
        ['orders|r|fluvo_migrator|{a}', 'tenants|policies|1'],
        ['orders|r|postgres|{a}', 'tenants|policies|1'],
      ),
    ).toEqual(['Besitzer, Rechte oder Policies weichen ab: orders']);
  });

  it('meldet eine leere Liste als Fehler, nicht als Gleichstand', () => {
    expect(ownershipFindings([], [])).toEqual(['Besitz-Abfrage lieferte nichts']);
  });
});

describe('cleanupSteps', () => {
  it('räumt beide Server ab, dann das geteilte Volume, zuletzt den Temp-Ordner', () => {
    expect(
      cleanupSteps({
        projects: ['fluvo-restore-check-a1b2c3d4-old', 'fluvo-restore-check-a1b2c3d4-new'],
        volume: 'fluvo-restore-check-a1b2c3d4-spool',
        tmp: '/tmp/fluvo-restore-check-a1b2c3d4',
      }),
    ).toEqual([
      { kind: 'down', project: 'fluvo-restore-check-a1b2c3d4-old' },
      { kind: 'down', project: 'fluvo-restore-check-a1b2c3d4-new' },
      { kind: 'volume', name: 'fluvo-restore-check-a1b2c3d4-spool' },
      { kind: 'tmp', path: '/tmp/fluvo-restore-check-a1b2c3d4' },
    ]);
  });

  it('lässt aus, was dieser Lauf nicht angelegt hat', () => {
    expect(cleanupSteps({ projects: [], volume: undefined, tmp: '/tmp/x' })).toEqual([
      { kind: 'tmp', path: '/tmp/x' },
    ]);
  });

  it('fasst nie ein fremdes Projekt an', () => {
    expect(() =>
      cleanupSteps({ projects: ['fluvo'], volume: undefined, tmp: undefined }),
    ).toThrow();
  });
});
