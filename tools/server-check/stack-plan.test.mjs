import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ageRecipientFrom,
  backupLogFindings,
  composeEnvironment,
  connectionFindings,
  ephemeralOverride,
  inSubnet,
  leakFindings,
  migrateOutputFindings,
  overrideYaml,
  publishedPortFindings,
  remoteAddresses,
  secretFiles,
  throwawaySecrets,
  throwawayTotpKey,
} from './stack-plan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXAMPLE_DIR = join(ROOT, 'deploy', 'server', 'secrets.example');

// Zähler statt Zufall: jeder Aufruf liefert andere, vorhersagbare Bytes.
function counterBytes() {
  let next = 0;
  return (size) => Buffer.alloc(size, (next += 1));
}

function parseEnv(text) {
  return Object.fromEntries(
    text
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'))
      .map((line) => {
        const at = line.indexOf('=');
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );
}

const exampleNames = (file) => Object.keys(parseEnv(readFileSync(join(EXAMPLE_DIR, file), 'utf8')));

const RECIPIENT = `age1${'q'.repeat(58)}`;

describe('throwawaySecrets', () => {
  it('liefert je Zugang ein eigenes Passwort aus mindestens 128 Bit Zufall', () => {
    const secrets = throwawaySecrets(counterBytes());
    const values = Object.values(secrets);
    expect(Object.keys(secrets).sort()).toEqual(
      [
        'appPassword',
        'backupPassword',
        'migratorPassword',
        'operatorPassword',
        'postgresPassword',
        'probeAppPassword',
        'probeMigratorPassword',
        'probePostgresPassword',
      ].sort(),
    );
    for (const value of values) expect(value).toMatch(/^[0-9a-f]{32,}$/);
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('throwawayTotpKey', () => {
  // Wie FLOVU_OPERATOR_TOTP_KEY auf dem Server: genau 32 Byte, base64url (ADR 0071 Punkt 4).
  it('liefert 32 Byte Zufall als base64url', () => {
    const key = throwawayTotpKey(counterBytes());
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(key, 'base64url')).toHaveLength(32);
  });
});

describe('secretFiles', () => {
  const secrets = throwawaySecrets(counterBytes());
  const totpKey = throwawayTotpKey(counterBytes());
  const files = Object.fromEntries(
    Object.entries(secretFiles(secrets, RECIPIENT, totpKey)).map(([file, text]) => [
      file,
      parseEnv(text),
    ]),
  );

  // Das Programm meldet sich als fluvo_operator an (ADR 0071 Punkt 1); den Schlüssel des zweiten Faktors hat nur es.
  it('gibt dem Programm das Passwort der Betreiber-Rolle und als einzigem den Schlüssel des zweiten Faktors', () => {
    expect(files['app.env'].FLOVU_OPERATOR_PASSWORD).toBe(files['db.env'].FLOVU_OPERATOR_PASSWORD);
    expect(files['app.env'].FLOVU_OPERATOR_TOTP_KEY).toBe(totpKey);
    for (const [file, entries] of Object.entries(files)) {
      if (file === 'app.env') continue;
      expect(Object.values(entries)).not.toContain(totpKey);
      expect(Object.keys(entries)).not.toContain('FLOVU_OPERATOR_TOTP_KEY');
    }
  });

  it('nimmt keinen Schlüssel an, der keine 32 Byte base64url sind', () => {
    expect(() => secretFiles(secrets, RECIPIENT, 'zu-kurz')).toThrow();
    expect(() => secretFiles(secrets, RECIPIENT, `${totpKey}\nFLOVU_OPERATOR_KEY=x`)).toThrow();
  });

  it('enthält genau die Namen der Beispiel-Dateien', () => {
    const examples = readdirSync(EXAMPLE_DIR).filter((file) => file.endsWith('.env'));
    expect(Object.keys(files).sort()).toEqual(examples.sort());
    for (const file of examples)
      expect(Object.keys(files[file]).sort()).toEqual(exampleNames(file).sort());
  });

  it('gibt zusammengehörigen Feldern denselben Wert', () => {
    expect(files['app.env'].FLOVU_APP_PASSWORD).toBe(files['db.env'].FLOVU_APP_PASSWORD);
    expect(files['ops.env'].FLOVU_APP_PASSWORD).toBe(files['db.env'].FLOVU_APP_PASSWORD);
    expect(files['ops.env'].FLOVU_MIGRATOR_PASSWORD).toBe(files['db.env'].FLOVU_MIGRATOR_PASSWORD);
    expect(files['backup.env'].FLOVU_BACKUP_DB_PASSWORD).toBe(
      files['db.env'].FLOVU_BACKUP_PASSWORD,
    );
    expect(files['backup.env'].FLOVU_BACKUP_PROBE_PASSWORD).toBe(
      files['backup-probe.env'].POSTGRES_PASSWORD,
    );
  });

  // In der Probe meldet sich niemand als fluvo_operator an; Skript 40 legt die Rolle dort ohne Anmeldung an.
  it('gibt der Probe kein Passwort der Betreiber-Rolle', () => {
    expect(Object.keys(files['backup-probe.env'])).not.toContain('FLOVU_OPERATOR_PASSWORD');
    expect(Object.keys(files['db.env'])).toContain('FLOVU_OPERATOR_PASSWORD');
  });

  it('gibt der Probe eigene Passwörter, nie die der Datenbank', () => {
    const db = Object.values(files['db.env']);
    for (const value of Object.values(files['backup-probe.env'])) expect(db).not.toContain(value);
  });

  it('sichert nur lokal, ohne Lebenszeichen und ohne Wächter', () => {
    expect(files['backup.env'].FLOVU_BACKUP_STORAGE).toBe('local-only');
    expect(files['backup.env'].FLOVU_BACKUP_AGE_RECIPIENT).toBe(RECIPIENT);
    expect(files['backup.env'].FLOVU_BACKUP_HEARTBEAT_URL).toBe('');
    expect(files['backup.env'].FLOVU_BACKUP_S3_SECRET_ACCESS_KEY).toBe('');
    expect(files['app.env'].FLOVU_ERROR_REPORT_URL).toBe('');
  });

  it('nimmt keinen Empfänger an, der kein öffentlicher age-Schlüssel ist', () => {
    expect(() => secretFiles(secrets, 'AGE-SECRET-KEY-1ERFUNDEN', totpKey)).toThrow();
    expect(() => secretFiles(secrets, `${RECIPIENT}\nFLOVU_OPERATOR_KEY=x`, totpKey)).toThrow();
  });
});

describe('ageRecipientFrom', () => {
  it('liest nur den öffentlichen Schlüssel aus der Ausgabe von age-keygen', () => {
    const output = [
      '# created: 2026-11-16T00:00:00Z',
      `# public key: ${RECIPIENT}`,
      `AGE-SECRET-KEY-1${'Q'.repeat(58)}`,
      '',
    ].join('\n');
    expect(ageRecipientFrom(output)).toBe(RECIPIENT);
    expect(ageRecipientFrom(`Public key: ${RECIPIENT}\n`)).toBe(RECIPIENT);
    expect(ageRecipientFrom(`AGE-SECRET-KEY-1${'Q'.repeat(58)}\n`)).toBeUndefined();
  });
});

// Ausschnitt aus `docker compose config --format json` der Server-Aufstellung.
function baseConfig() {
  const bind = (source, target) => ({
    type: 'bind',
    source,
    target,
    read_only: true,
    bind: { create_host_path: false },
  });
  return {
    services: {
      proxy: {
        user: '65532:65532',
        tmpfs: ['/tmp'],
        volumes: [bind('/repo/deploy/server/proxy/traefik.yml', '/etc/traefik/traefik.yml')],
      },
      db: {
        user: '999:999',
        tmpfs: ['/tmp', '/var/run/postgresql'],
        volumes: [
          { type: 'volume', source: 'pgdata', target: '/var/lib/postgresql/data', volume: {} },
          bind('/repo/deploy/server/postgres/pg_hba.conf', '/etc/postgresql/pg_hba.conf'),
        ],
      },
      backup: {
        user: '999:999',
        tmpfs: ['/tmp'],
        volumes: [{ type: 'volume', source: 'backup-spool', target: '/backups', volume: {} }],
      },
      app: { user: '1000:1000', tmpfs: ['/tmp'] },
    },
    volumes: { pgdata: { name: 'x_pgdata' }, 'backup-spool': { name: 'x_backup-spool' } },
  };
}

describe('ephemeralOverride', () => {
  it('ersetzt jedes benannte Volume durch einen tmpfs, der dem Nutzer des Dienstes gehört', () => {
    const override = ephemeralOverride(baseConfig(), {});
    expect(override.services.db.volumes).toEqual([baseConfig().services.db.volumes[1]]);
    expect(override.services.db.tmpfs).toEqual([
      '/tmp',
      '/var/run/postgresql',
      '/var/lib/postgresql/data:size=1g,uid=999,gid=999,mode=0700',
    ]);
    expect(override.services.backup.volumes).toEqual([]);
    expect(override.services.backup.tmpfs).toEqual([
      '/tmp',
      '/backups:size=1g,uid=999,gid=999,mode=0700',
    ]);
    expect(Object.keys(override.services).sort()).toEqual(['backup', 'db']);
    expect(override.resetVolumes.sort()).toEqual(['backup-spool', 'pgdata']);
  });

  it('legt ein Volume auf Wunsch in einen Ordner, damit es einen Neustart übersteht', () => {
    const override = ephemeralOverride(baseConfig(), { persist: { pgdata: '/tmp/check/pgdata' } });
    expect(override.services.db.volumes).toEqual([
      baseConfig().services.db.volumes[1],
      {
        type: 'bind',
        source: '/tmp/check/pgdata',
        target: '/var/lib/postgresql/data',
        bind: { create_host_path: false },
      },
    ]);
    expect(override.services.db.tmpfs).toEqual(['/tmp', '/var/run/postgresql']);
  });

  it('nimmt keinen Dienst ohne festen Nutzer an', () => {
    const config = baseConfig();
    delete config.services.db.user;
    expect(() => ephemeralOverride(config, {})).toThrow(/db/);
  });
});

describe('overrideYaml', () => {
  it('ersetzt Listen ausdrücklich und entfernt die benannten Volumes', () => {
    const yaml = overrideYaml(ephemeralOverride(baseConfig(), {}));
    expect(yaml).toContain('  db:\n    volumes: !override\n      - {"type":"bind"');
    expect(yaml).toContain('    tmpfs: !override\n      - "/tmp"\n');
    expect(yaml).toContain('  backup:\n    volumes: !override []\n');
    expect(yaml).toContain('volumes:\n  pgdata: !reset null\n  backup-spool: !reset null\n');
  });
});

describe('composeEnvironment', () => {
  it('lässt eigene Werte für fluvo, Postgres, Compose und Docker außen vor', () => {
    const env = composeEnvironment(
      {
        PATH: '/bin',
        FLOVU_APP_PASSWORD: 'x',
        PGHOST: 'y',
        COMPOSE_PROFILES: 'ops',
        DOCKER_HOST: 'z',
      },
      { FLOVU_SECRETS_DIR: '/tmp/s' },
    );
    expect(env).toEqual({ PATH: '/bin', FLOVU_SECRETS_DIR: '/tmp/s' });
  });

  it('lässt auch Werte unter den alten Namen außen vor (ADR 0063)', () => {
    expect(composeEnvironment({ PATH: '/bin', FLUVO_HSTS_SECONDS: '1' }, {})).toEqual({
      PATH: '/bin',
    });
  });
});

describe('remoteAddresses', () => {
  const HEADER =
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
  it('liest die Gegenstellen bestehender Verbindungen auf einem Port, IPv4 und IPv6', () => {
    const tcp = [
      HEADER,
      // 0.0.0.0:8443 lauschend — keine Gegenstelle
      '   0: 00000000:20FB 00000000:0000 0A 00000000:00000000 00:00000000 00000000 65532 0 1 1',
      // 10.157.0.2:8443 ← 10.157.0.50:40000, verbunden
      '   1: 02009D0A:20FB 32009D0A:9C40 01 00000000:00000000 00:00000000 00000000 65532 0 2 1',
      // 10.157.1.2:51000 → fluvo:3000, anderer Port
      '   2: 02019D0A:C738 03019D0A:0BB8 01 00000000:00000000 00:00000000 00000000 65532 0 3 1',
    ].join('\n');
    const tcp6 = [
      HEADER,
      // [fd57:157::2]:8443 ← [fd57:157::50]:40001
      '   0: 570157FD000000000000000002000000:20FB 570157FD000000000000000050000000:9C41 01 0 0 0 65532 0 4 1',
      // IPv4 über IPv6-Socket: ::ffff:10.157.0.1
      '   1: 0000000000000000FFFF000002009D0A:20FB 0000000000000000FFFF000001009D0A:9C42 01 0 0 0 65532 0 5 1',
    ].join('\n');
    expect(remoteAddresses(`${tcp}\n${tcp6}`, 8443)).toEqual([
      '10.157.0.50',
      'fd57:157::50',
      '10.157.0.1',
    ]);
  });
});

describe('inSubnet', () => {
  it('ordnet IPv4-Adressen einem Subnetz zu', () => {
    expect(inSubnet('10.157.2.7', '10.157.2.0/24')).toBe(true);
    expect(inSubnet('10.157.3.7', '10.157.2.0/24')).toBe(false);
    expect(inSubnet('fd57:157::2', '10.157.2.0/24')).toBe(false);
  });
});

describe('connectionFindings', () => {
  const SUBNETS = { database: '10.157.2.0/24', backup: '10.157.3.0/24', migrate: '10.157.6.0/24' };

  it('verlangt mindestens eine Verbindung des Programms und erlaubt je Netz nur die eigene Rolle', () => {
    expect(
      connectionFindings(
        [
          { user: 'fluvo_app', address: '10.157.2.3' },
          { user: 'fluvo_backup', address: '10.157.3.3' },
          { user: 'fluvo_migrator', address: '10.157.6.3' },
          { user: 'fluvo_app', address: '10.157.6.3' },
        ],
        SUBNETS,
      ),
    ).toEqual([]);
    expect(
      connectionFindings(
        [
          { user: 'fluvo_app', address: '10.157.2.3' },
          { user: 'fluvo_backup', address: '10.157.6.3' },
        ],
        SUBNETS,
      ),
    ).toEqual([expect.stringMatching(/fluvo_backup.*migrate/)]);
    expect(connectionFindings([], SUBNETS)).toEqual([expect.stringMatching(/fluvo_app/)]);
  });

  // Die Betreiber-Rolle nur aus dem Netz des Programms (ADR 0071 Punkt 1).
  it('erlaubt fluvo_operator nur aus dem Netz database', () => {
    const app = { user: 'fluvo_app', address: '10.157.2.3' };
    expect(
      connectionFindings([app, { user: 'fluvo_operator', address: '10.157.2.3' }], SUBNETS),
    ).toEqual([]);
    for (const address of ['10.157.6.3', '10.157.3.3']) {
      expect(connectionFindings([app, { user: 'fluvo_operator', address }], SUBNETS)).toEqual([
        expect.stringMatching(/fluvo_operator/),
      ]);
    }
  });

  it('meldet fremde Rollen und Verbindungen aus anderen Netzen, nur mit Rolle und Netz', () => {
    const findings = connectionFindings(
      [
        { user: 'fluvo_app', address: '10.157.2.3' },
        { user: 'fluvo_migrator', address: '10.157.2.3' },
        { user: 'postgres', address: '10.157.3.3' },
        { user: 'fluvo_app', address: '172.17.0.2' },
      ],
      SUBNETS,
    );
    expect(findings).toHaveLength(3);
    expect(findings.join('\n')).not.toMatch(/172\.17|10\.157\.\d+\.3/);
  });
});

describe('publishedPortFindings', () => {
  const entry = (service, ports) => ({
    Service: service,
    Publishers: ports.map(([target, published]) => ({
      URL: '0.0.0.0',
      TargetPort: target,
      PublishedPort: published,
      Protocol: 'tcp',
    })),
  });

  it('erlaubt veröffentlichte Ports nur am Türsteher, genau 8080 und 8443', () => {
    expect(
      publishedPortFindings([
        entry('proxy', [
          [8080, 18080],
          [8443, 18443],
        ]),
        entry('app', [[3000, 0]]),
        entry('db', []),
      ]),
    ).toEqual([]);
    expect(
      publishedPortFindings([entry('proxy', [[8443, 18443]]), entry('db', [[5432, 5432]])]),
    ).toEqual([expect.stringMatching(/proxy/), expect.stringMatching(/\bdb\b/)]);
  });
});

describe('leakFindings', () => {
  it('nennt nur den Namen eines Werts, der im Text steht', () => {
    const findings = leakFindings('Protokoll app', 'start ... abc123 ...', {
      FLOVU_APP_PASSWORD: 'abc123',
      POSTGRES_PASSWORD: 'zzz999',
      EMPTY: '',
    });
    expect(findings).toEqual(['Protokoll app enthält FLOVU_APP_PASSWORD']);
  });
});

// `deploy/server/deploy.sh` zählt den Umbau nur mit der Zeile „Umbau fertig: N …“ auf stdout von `compose run -T ops`;
// `ops` schreibt kein Protokoll, die Zeile muss also über die Ausgabe des Aufrufs ankommen.
describe('migrateOutputFindings', () => {
  const DONE = 'Umbau fertig: 3 Migration(en) angewandt.\n';

  it('nimmt einen Umbau mit Exit 0 und der Zeile auf stdout', () => {
    expect(migrateOutputFindings({ code: 0, stdout: DONE, stderr: '' })).toEqual([]);
    expect(
      migrateOutputFindings({
        code: 0,
        stdout: 'Umbau fertig: 0 Migration(en) angewandt.\n',
        stderr: '',
      }),
    ).toEqual([]);
  });

  it('meldet einen Umbau, dessen Zeile nicht auf stdout ankommt', () => {
    for (const run of [
      { code: 0, stdout: '', stderr: '' },
      { code: 0, stdout: '', stderr: DONE },
      { code: 0, stdout: 'Umbau fertig: Migration(en) angewandt.\n', stderr: '' },
    ]) {
      expect(migrateOutputFindings(run), JSON.stringify(run)).toEqual([
        expect.stringMatching(/Umbau fertig: N/),
      ]);
    }
  });

  it('meldet einen Exit ungleich 0', () => {
    expect(migrateOutputFindings({ code: 1, stdout: '', stderr: 'Abbruch: x\n' })).toEqual([
      'Umbau endete mit 1',
    ]);
  });
});

describe('backupLogFindings', () => {
  const line = (event) => JSON.stringify({ time: '2026-11-16T00:00:00.000Z', event });

  it('verlangt einen gelungenen Lauf und meldet Fehlschläge mit dem Ereignisnamen', () => {
    expect(
      backupLogFindings(
        [line('serve_started'), line('run_started'), line('run_succeeded')].join('\n'),
      ),
    ).toEqual([]);
    expect(
      backupLogFindings([line('serve_started'), line('self_check_failed')].join('\n')),
    ).toEqual([expect.stringMatching(/self_check_failed/)]);
    expect(backupLogFindings(`kein json\n${line('serve_started')}`)).toEqual([
      expect.stringMatching(/run_succeeded/),
    ]);
  });
});
