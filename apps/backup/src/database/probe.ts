// Zugang zur Wegwerf-Probe (ADR 0062 D3): eine zweite Postgres-Instanz mit Datenverzeichnis im
// Arbeitsspeicher, nur im Proben-Netz erreichbar, mit eigenem Superuser. In ihr legt der Container
// je Lauf eine leere Datenbank `fluvo_probe` an, spielt den Abzug hinein, prüft Inhalt und Rechte und
// verwirft sie wieder. Die Anwendung verbindet sich nie mit ihr; sie hält nie dauerhaft Daten.
import pg from 'pg';
import type { BackupConfig } from '../config.ts';
import { PROBE_DATABASE } from '../pipeline.ts';
import {
  MIGRATION_STATE_SQL,
  OWNERSHIP_SQL,
  SECURITY_CATALOGUE_SQL,
  TENANT_CONTEXT_PROBE_SQL,
} from './sql-files.ts';

export { PROBE_DATABASE };

export type ProbeFinding =
  | 'no_tables'
  | 'unsealed'
  | 'app_privileged'
  | 'superuser_owned'
  | 'app_owned'
  | 'order_events_privileges'
  | 'tenants_privileges'
  | 'tenant_context_not_required';
export type ProbeCheck = { ok: true; tables: number } | { ok: false; findings: ProbeFinding[] };
export type ProbeDatabase = {
  reset(): Promise<void>;
  check(): Promise<ProbeCheck>;
  migrationState(): Promise<string | undefined>;
  ownership(): Promise<string[]>;
  drop(): Promise<void>;
  close(): Promise<void>;
};

// Feste Texte; die Rollennamen sind die von fluvo (die Prüf-Abfragen nennen fluvo_app ebenso).
// CREATE und DROP DATABASE gehen nicht in einer Transaktion, deshalb einzeln.
const DROP_DATABASE = 'drop database if exists fluvo_probe with (force)';
const CREATE_DATABASE = [
  'create database fluvo_probe owner fluvo_migrator template template0',
  'revoke all on database fluvo_probe from public',
  'grant connect on database fluvo_probe to fluvo_app',
];
// Besitz und Rechte wie bei der Ersteinrichtung (docker/postgres/init/20-fluvo-roles.sh).
const PREPARE_SCHEMA = `alter schema public owner to fluvo_migrator;
revoke all on schema public from public;
grant usage on schema public to fluvo_app;`;
const COUNT_TENANTS = 'select count(*)::int as tenants from public.tenants';

// Erwartete Rechte der Laufzeitrolle (Regel 7: order_events nur lesen und anfügen).
const ORDER_EVENTS_PRIVILEGES = 'INSERT,SELECT';
const TENANTS_PRIVILEGES = 'SELECT';

const CONNECT_TIMEOUT_MS = 30_000;

type CatalogueRow = {
  unsealed: string;
  total: string;
  privileged: boolean | null;
  superuser_owned: string;
  app_owned: string;
  order_events_privileges: string;
  order_events_column_privileges: string;
  tenants_privileges: string;
  tenants_column_privileges: string;
};

function findingsOf(row: CatalogueRow): ProbeFinding[] {
  const checks: ReadonlyArray<readonly [boolean, ProbeFinding]> = [
    [Number(row.total) === 0, 'no_tables'],
    [Number(row.unsealed) > 0, 'unsealed'],
    [row.privileged !== false, 'app_privileged'],
    [Number(row.superuser_owned) > 0, 'superuser_owned'],
    [Number(row.app_owned) > 0, 'app_owned'],
    [
      row.order_events_privileges !== ORDER_EVENTS_PRIVILEGES ||
        row.order_events_column_privileges !== '',
      'order_events_privileges',
    ],
    [
      row.tenants_privileges !== TENANTS_PRIVILEGES ||
        // Auf einzelne Spalten nur UPDATE; welche, gleicht der Vergleich mit der Quelle ab.
        row.tenants_column_privileges
          .split(',')
          .some((entry) => entry !== '' && !entry.endsWith(':UPDATE')),
      'tenants_privileges',
    ],
  ];
  return checks.filter(([failed]) => failed).map(([, finding]) => finding);
}

/**
 * Verbindungsangaben zur Probe. Sie liegt im eigenen Proben-Netz und spricht nie TLS — ausdrücklich
 * `ssl: false`, gleich was für die Quelle gilt und was PGSSLMODE sagt.
 */
export function probeClientConfig(cfg: BackupConfig['probe'], database: string): pg.ClientConfig {
  return {
    host: cfg.host,
    port: cfg.port,
    database,
    user: cfg.user,
    password: cfg.password,
    application_name: 'fluvo-backup-probe',
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    ssl: false,
  };
}

function newClient(cfg: BackupConfig['probe'], database: string): pg.Client {
  const client = new pg.Client(probeClientConfig(cfg, database));
  // Ohne Zuhörer beendet ein Verbindungsfehler im Leerlauf den Prozess; der nächste Aufruf scheitert dann ohnehin.
  client.on('error', () => {});
  return client;
}

// Lesen als Laufzeitrolle ohne Restaurant-Kontext muss scheitern (Regel 6). Die Probe meldet das als
// Hinweis; ohne Zeilen in tenants wertet Postgres die Policy womöglich gar nicht aus — dann entfällt
// dieser Teil.
async function tenantContextRequired(client: pg.Client): Promise<boolean> {
  const counted = await client.query<{ tenants: number }>(COUNT_TENANTS);
  if ((counted.rows[0]?.tenants ?? 0) === 0) return true;
  let noticed = false;
  const onNotice = (notice: { message?: string | undefined }): void => {
    if (notice.message === 'tenant_context_required') noticed = true;
  };
  client.on('notice', onNotice);
  try {
    await client.query('set role fluvo_app');
    await client.query(TENANT_CONTEXT_PROBE_SQL);
    return noticed;
  } catch {
    return false;
  } finally {
    client.off('notice', onNotice);
    await client.query('reset role');
  }
}

export async function connectProbe(cfg: BackupConfig['probe']): Promise<ProbeDatabase> {
  const admin = newClient(cfg, 'postgres');
  await admin.connect();
  let copy: pg.Client | undefined;

  const openCopy = async (): Promise<pg.Client> => {
    if (copy !== undefined) return copy;
    const client = newClient(cfg, PROBE_DATABASE);
    await client.connect();
    copy = client;
    return client;
  };
  const closeCopy = async (): Promise<void> => {
    const client = copy;
    copy = undefined;
    // Eine offen gebliebene Verbindung trennt das Entfernen der Datenbank selbst (`with (force)`), sonst das Prozessende.
    await client?.end().catch(() => {});
  };
  const dropDatabase = async (): Promise<void> => {
    await closeCopy();
    await admin.query(DROP_DATABASE);
  };

  return {
    async reset() {
      await dropDatabase();
      for (const statement of CREATE_DATABASE) await admin.query(statement);
      await (await openCopy()).query(PREPARE_SCHEMA);
    },
    async check() {
      const client = await openCopy();
      const catalogue = await client.query<CatalogueRow>(SECURITY_CATALOGUE_SQL);
      const row = catalogue.rows[0];
      if (row === undefined) return { ok: false, findings: ['no_tables'] };
      const findings = findingsOf(row);
      if (!(await tenantContextRequired(client))) findings.push('tenant_context_not_required');
      return findings.length === 0
        ? { ok: true, tables: Number(row.total) }
        : { ok: false, findings };
    },
    async migrationState() {
      try {
        const result = await (await openCopy()).query<{ state: string }>(MIGRATION_STATE_SQL);
        return result.rows[0]?.state;
      } catch {
        // Ohne Migrations-Tabelle in der Kopie entfällt nur der Vergleich.
        return undefined;
      }
    },
    async ownership() {
      const result = await (await openCopy()).query<{ line: string }>(OWNERSHIP_SQL);
      return result.rows.map((row) => row.line);
    },
    drop: dropDatabase,
    async close() {
      await closeCopy();
      await admin.end();
    },
  };
}
