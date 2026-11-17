// Zugang zur Datenbank der Anwendung mit der nur lesenden Sicherungsrolle (ADR 0062 D3). Einziger
// direkter Datenbank-Zugriff außerhalb packages/db (Prüfregel no-direct-pg, Ausnahme für diesen
// Ordner). Hier wird nur gelesen: die eigene Rolle, die Sperre, Migrationsstand und Rechte-Katalog.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { z } from 'zod';
import type { BackupConfig } from '../config.ts';
import { MIGRATION_STATE_SQL, OWNERSHIP_SQL, ROLE_SELF_CHECK_SQL } from './sql-files.ts';

export type SelfCheckProblem =
  | 'missing_role'
  | 'superuser'
  | 'no_bypassrls'
  | 'can_create_db'
  | 'can_create_role'
  | 'replication'
  | 'no_inherit'
  | 'not_read_only'
  | 'missing_read_all_data'
  | 'extra_membership'
  | 'has_members'
  | 'owns_objects'
  | 'can_write'
  | 'app_role_privileged';
export type SelfCheck = { ok: true } | { ok: false; problems: SelfCheckProblem[] };
export type SourceDatabase = {
  selfCheck(): Promise<SelfCheck>;
  tryLock(): Promise<boolean>;
  unlock(): Promise<void>;
  migrationState(): Promise<string | undefined>;
  /** Zahl der angewandten Migrationen; 0, solange es das Ledger noch nicht gibt. Wirft, wenn unlesbar. */
  appliedMigrations(): Promise<number>;
  ownership(): Promise<string[]>;
  close(): Promise<void>;
};

// Fester Schlüssel der Advisory-Sperre: „fluvo backup“ als Zahl. Kein anderer Teil von fluvo nutzt ihn.
const BACKUP_LOCK_KEY = '7366112085';
const CONNECT_TIMEOUT_MS = 30_000;
const STATEMENT_TIMEOUT_MS = 60_000;

// Was die Prüfungen vom Treiber brauchen; die Zeilen werden mit Zod gelesen, nicht behauptet.
type RowSource = { query(text: string, values: unknown[]): Promise<{ rows: unknown[] }> };

const SelfCheckRowSchema = z.object({
  role_exists: z.boolean(),
  is_superuser: z.boolean(),
  bypasses_rls: z.boolean(),
  can_create_db: z.boolean(),
  can_create_role: z.boolean(),
  can_replicate: z.boolean(),
  inherits: z.boolean(),
  read_only: z.boolean(),
  reads_all_data: z.boolean(),
  extra_memberships: z.number().int(),
  members: z.number().int(),
  owned_objects: z.number().int(),
  writable_tables: z.number().int(),
});
type SelfCheckRow = z.infer<typeof SelfCheckRowSchema>;
const AppRoleRowSchema = z.object({ privileged: z.boolean().nullable() });

function problemsOf(row: SelfCheckRow): SelfCheckProblem[] {
  if (!row.role_exists) return ['missing_role'];
  const checks: ReadonlyArray<readonly [boolean, SelfCheckProblem]> = [
    [row.is_superuser, 'superuser'],
    [!row.bypasses_rls, 'no_bypassrls'],
    [row.can_create_db, 'can_create_db'],
    [row.can_create_role, 'can_create_role'],
    [row.can_replicate, 'replication'],
    [!row.inherits, 'no_inherit'],
    [!row.read_only, 'not_read_only'],
    [!row.reads_all_data, 'missing_read_all_data'],
    [row.extra_memberships > 0, 'extra_membership'],
    [row.members > 0, 'has_members'],
    [row.owned_objects > 0, 'owns_objects'],
    [row.writable_tables > 0, 'can_write'],
  ];
  return checks.filter(([failed]) => failed).map(([, problem]) => problem);
}

/** Prüft die Rolle mit dem Namen `roleName` gegen die Vorgaben von ADR 0062 D3. */
export async function roleSelfCheck(client: RowSource, roleName: string): Promise<SelfCheck> {
  const result = await client.query(ROLE_SELF_CHECK_SQL, [roleName]);
  const row = SelfCheckRowSchema.safeParse(result.rows[0]);
  if (!row.success) return { ok: false, problems: ['missing_role'] };
  const problems = problemsOf(row.data);
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

// Die Wegwerf-Probe legt die Laufzeitrolle frisch an; ob sie in Produktion Sonderrechte hat, sieht
// nur die Quelle. Fehlt sie oder ist die Angabe nicht lesbar, gilt das ebenfalls als Problem.
const APP_ROLE_SQL =
  'select rolsuper or rolbypassrls as privileged from pg_roles where rolname = $1::name';
const APP_ROLE = 'fluvo_app';

// Das Ledger des Umbau-Läufers. Fehlt es, lief noch kein Umbau; jeder andere Fehler beim Lesen wirft, damit
// eine unlesbare Datenbank nie als leer gilt und eine Sicherung still ausfällt.
const LEDGER_PRESENT_SQL =
  "select to_regclass('drizzle.__drizzle_migrations') is not null as present";
const LEDGER_COUNT_SQL = 'select count(*)::int as applied from drizzle.__drizzle_migrations';
const LedgerPresentSchema = z.object({ present: z.boolean() });
const LedgerCountSchema = z.object({ applied: z.number().int().nonnegative() });

/** Prüft, dass die Laufzeitrolle in der Datenbank der Anwendung weder Superuser ist noch RLS umgeht. */
export async function appRoleCheck(client: RowSource, appRole: string): Promise<SelfCheck> {
  const result = await client.query(APP_ROLE_SQL, [appRole]);
  const row = AppRoleRowSchema.safeParse(result.rows[0]);
  return row.success && row.data.privileged === false
    ? { ok: true }
    : { ok: false, problems: ['app_role_privileged'] };
}

/**
 * Verbindungsangaben zur Quelle. TLS immer ausdrücklich (Q32): `ssl: false` bei `off` — sonst entschiede
 * node-pg nach PGSSLMODE —, bei `verify-full` Prüfung von Zertifikat und Rechnernamen gegen die genannte
 * Stelle. Die Datei wird je Verbindung gelesen; ob sie lesbar ist, prüft schon der Start.
 */
export function sourceClientConfig(cfg: BackupConfig['source']): pg.ClientConfig {
  return {
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    application_name: 'fluvo-backup',
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    ssl:
      cfg.tls.mode === 'verify-full'
        ? { ca: readFileSync(cfg.tls.caFile, 'utf8'), rejectUnauthorized: true }
        : false,
  };
}

export async function connectSource(cfg: BackupConfig['source']): Promise<SourceDatabase> {
  const client = new pg.Client(sourceClientConfig(cfg));
  // Ohne Zuhörer beendet ein Verbindungsfehler im Leerlauf den Prozess; der nächste Aufruf scheitert
  // dann ohnehin und wird als Fehlschlag gemeldet.
  client.on('error', () => {});
  await client.connect();
  return {
    async selfCheck() {
      const who = await client.query<{ name: string }>('select current_user as name');
      const own = await roleSelfCheck(client, who.rows[0]?.name ?? cfg.user);
      const app = await appRoleCheck(client, APP_ROLE);
      const problems = [...(own.ok ? [] : own.problems), ...(app.ok ? [] : app.problems)];
      return problems.length === 0 ? { ok: true } : { ok: false, problems };
    },
    async tryLock() {
      const result = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock($1::bigint) as locked',
        [BACKUP_LOCK_KEY],
      );
      return result.rows[0]?.locked === true;
    },
    async unlock() {
      await client.query('select pg_advisory_unlock($1::bigint)', [BACKUP_LOCK_KEY]);
    },
    async migrationState() {
      try {
        const result = await client.query<{ state: string }>(MIGRATION_STATE_SQL);
        return result.rows[0]?.state;
      } catch {
        // Ohne lesbaren Migrationsstand wird nur der Vergleich mit der Kopie übersprungen.
        return undefined;
      }
    },
    async appliedMigrations() {
      const present = LedgerPresentSchema.parse((await client.query(LEDGER_PRESENT_SQL)).rows[0]);
      if (!present.present) return 0;
      return LedgerCountSchema.parse((await client.query(LEDGER_COUNT_SQL)).rows[0]).applied;
    },
    async ownership() {
      const result = await client.query<{ line: string }>(OWNERSHIP_SQL);
      return result.rows.map((row) => row.line);
    },
    async close() {
      await client.end();
    },
  };
}
