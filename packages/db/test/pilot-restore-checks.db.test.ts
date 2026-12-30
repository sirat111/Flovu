import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';

// Die Prüfungen nach dem Zurückspielen einer Pilot-Sicherung (`pnpm db:restore-check`) laufen sonst
// nur gegen eine zurückgespielte Kopie. Hier dieselben SQL-Dateien gegen die echte Test-DB als
// Laufzeitrolle: Sie müssen eine korrekt eingerichtete DB als korrekt erkennen — und der
// Restaurant-Probe muss ein Lesen mit Restaurant-Kontext als Fehlschlag melden.

const sql = (name: string): string =>
  readFileSync(
    fileURLToPath(new URL(`../../../apps/backup/src/database/sql/${name}`, import.meta.url)),
    'utf8',
  );

describe('pilot restore checks against a correctly set up database (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let tenantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    // Ohne Zeile in `tenants` würde die Policy beim Lesen womöglich gar nicht ausgewertet.
    tenantId = (await seedTenant(migrator)).id;
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  interface CatalogueRow {
    unsealed: string;
    total: string;
    privileged: boolean;
    superuser_owned: string;
    app_owned: string;
    order_events_privileges: string;
    order_events_column_privileges: string;
    tenants_privileges: string;
    tenants_column_privileges: string;
    unsealed_names: string;
  }

  it('finds every fluvo table sealed, no privileged owner and append-only order_events', async () => {
    const row = (await app.query<CatalogueRow>(sql('security-catalogue.sql'))).rows[0];
    expect(row).toBeDefined();
    expect(row?.unsealed).toBe('0');
    expect(Number(row?.total)).toBeGreaterThan(0);
    expect(row?.privileged).toBe(false);
    expect(row?.superuser_owned).toBe('0');
    expect(row?.app_owned).toBe('0');
    expect(row?.order_events_privileges).toBe('INSERT,SELECT');
    expect(row?.order_events_column_privileges).toBe('');
    // Soll-Stand aus den Migrationen: lesen (0000), Abholzeit (0024), Adresse und Telefon (0036), Löschfristen (0049), Ortsvorwahl (0061), zweite Nummer (0069), Grenzen für große Bestellungen (0078) und für Website-Bestellungen (0081).
    expect(row?.tenants_privileges).toBe('SELECT');
    expect(row?.tenants_column_privileges).toBe(
      'area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE',
    );
    expect(row?.unsealed_names).toBe('');
  });

  it('notices any further privilege of the runtime role on tenants', async () => {
    await migrator.query('begin');
    try {
      await migrator.query('grant update (name) on public.tenants to fluvo_app');
      const row = (await migrator.query<CatalogueRow>(sql('security-catalogue.sql'))).rows[0];
      expect(row?.tenants_column_privileges).toBe(
        'area_code:UPDATE,city:UPDATE,customer_entry_retention_months:UPDATE,large_order_lead_hours:UPDATE,large_order_threshold_items:UPDATE,name:UPDATE,order_customer_data_retention_months:UPDATE,phone:UPDATE,pickup_time_minutes:UPDATE,postal_code:UPDATE,street_line:UPDATE,transfer_phone:UPDATE,website_max_open_per_guest:UPDATE,website_max_total_cents:UPDATE,website_max_waiting:UPDATE',
      );
    } finally {
      await migrator.query('rollback');
    }
  });

  // Ein Recht auf einzelne Spalten zeigt has_table_privilege nicht; der Katalog muss es trotzdem melden.
  // Die Prüfung gilt der Rolle fluvo_app beim Namen und lässt sich darum in einer zurückgerollten
  // Transaktion des Eigentümers nachweisen, ohne die gemeinsame Test-DB zu verändern.
  it('notices a column-level UPDATE on order_events', async () => {
    await migrator.query('begin');
    try {
      await migrator.query('grant update (payload) on public.order_events to fluvo_app');
      const row = (await migrator.query<CatalogueRow>(sql('security-catalogue.sql'))).rows[0];
      expect(row?.order_events_privileges).toBe('INSERT,SELECT');
      expect(row?.order_events_column_privileges).toBe('UPDATE');
    } finally {
      await migrator.query('rollback');
    }
  });

  it('reports the migration state used to decide whether source and copy are comparable', async () => {
    const result = await migrator.query<{ state: string }>(sql('migration-state.sql'));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.state).toMatch(/^[1-9]\d*\|\d+$/);
  });

  it('confirms that reading without a tenant context fails with 42704', async () => {
    const notices: string[] = [];
    const onNotice = (notice: { readonly message?: string | undefined }): void => {
      notices.push(notice.message ?? '');
    };
    app.on('notice', onNotice);
    try {
      await app.query(sql('tenant-context-probe.sql'));
    } finally {
      app.off('notice', onNotice);
    }
    expect(notices).toContain('tenant_context_required');
  });

  it('reports a failure when reading works, i.e. a tenant context is present', async () => {
    await expect(
      runAsTenant(app, tenantId, () => app.query(sql('tenant-context-probe.sql'))),
    ).rejects.toMatchObject({ code: 'P0001' });
  });

  // pg_dump lässt Rechte weg, die den Standardrechten entsprechen; die zurückgespielte Tabelle hat dann
  // gar keinen Eintrag statt eines ausdrücklichen. Beides muss dieselbe Zeile ergeben — Spaltenrechte
  // (etwa UPDATE auf eine einzelne Spalte) gehören zum Vergleich dazu.
  it('writes the same line for default and explicitly reset privileges and lists column privileges', async () => {
    const linesFor = async (): Promise<string[]> =>
      (await migrator.query<{ line: string }>(sql('ownership.sql'))).rows
        .map((r) => r.line)
        .filter((line) => line.startsWith('acl_probe'));
    await migrator.query('begin');
    try {
      await migrator.query('create table public.acl_probe (id int, note text)');
      const untouched = await linesFor();
      await migrator.query('grant select on public.acl_probe to fluvo_app');
      await migrator.query('revoke all on public.acl_probe from fluvo_app');
      expect(await linesFor()).toEqual(untouched);
      await migrator.query('grant update (note) on public.acl_probe to fluvo_app');
      expect(await linesFor()).toContainEqual(
        expect.stringMatching(/^acl_probe\.note\|column\|.*fluvo_app=w\//),
      );
    } finally {
      await migrator.query('rollback');
    }
  });

  it('lists owner and privileges of the fluvo tables for the source/target comparison', async () => {
    const result = await migrator.query<{ line: string }>(sql('ownership.sql'));
    const lines = result.rows.map((r) => r.line);
    const orderEvents = lines.find((line) => line.startsWith('order_events|r|'));
    expect(orderEvents).toBeDefined();
    expect(orderEvents).toContain('|fluvo_migrator|');
    expect(orderEvents).toMatch(/fluvo_app=ar\//);
    // Zahl der Policies je Tabelle gehört zum Vergleich: eine verlorene Policy muss auffallen.
    expect(lines).toContainEqual(expect.stringMatching(/^order_events\|policies\|[1-9]\d*$/));
  });
});
