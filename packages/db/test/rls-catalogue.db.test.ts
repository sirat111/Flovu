import { OPERATOR_TABLE_GRANTS } from '@fluvo/db/maintenance';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';
import { hasTablePrivilege } from './helpers/grants.js';
import { PER_TENANT_TABLE_RULES, perTenantPolicyProblems } from './helpers/per-tenant-policies.js';

// Katalog-weiter Waechter (Regel 6/7): JEDE vom Migrator besessene Tabelle im Schema `public` mit
// Spalte `tenant_id` MUSS RLS ENABLE **und** FORCE tragen, mindestens eine Policy haben und der
// Laufzeitrolle `fluvo_app` KEIN DELETE geben (ausser den Personendaten unten). Anders als die Tabellen-Einzeltests zaehlt dieser
// Test keine festen Namen auf — er liest den Katalog und deckt damit JEDE kuenftige Tabelle
// automatisch ab. Faellt eine neue Tabelle ohne tenant_id an, muss sie bewusst in EXCEPTIONS mit
// Begruendung aufgenommen werden; sonst schlaegt der Strukturtest fehl. Loeschen darf `fluvo_app` nur die
// Personendaten in DELETABLE_PERSONAL_DATA.
//
// Ausnahmen (Tabellen OHNE tenant_id):
//  - `tenants`: traegt selbst keine `tenant_id` — die Policy laeuft ueber die eigene `id`
//    (SKILL fluvo-multi-tenant). RLS ist trotzdem ENABLE+FORCE mit Policy; `fluvo_app` hat
//    nur SELECT. Wird von der tenant_id-Schleife bewusst ausgenommen und separat geprueft.
//  - `streets`: gemeinsame Nachschlage-Tabelle mit ausschliesslich oeffentlichen OpenStreetMap-Daten
//    OHNE jeden Personenbezug, fuer alle Tenants identisch (ADR 0029, [FEST]). Eng
//    umrissene, dokumentierte Ausnahme von Regel 6 nach Vorbild `tenants`: RLS ist ENABLE+FORCE mit
//    Policy fuer alle lesbar; `fluvo_app` hat nur SELECT (kein INSERT/UPDATE/DELETE — Pflege nur ueber
//    den Import als Migrator-/Importer-Rolle). Jede Lese-Abfrage laeuft weiter INNERHALB `withTenant`
//    und joint auf die PLZ der `delivery_zones` des Tenants. Separat geprueft (siehe unten + grants-matrix).
//  - `operator_accounts`, `operator_audit_log`, `operator_price_list_versions`: Tabellen des Betreiber-Bereichs (ADR 0069 A, Ausnahme von
//    Regel 6 zugestimmt). Sie gehören keinem Restaurant; RLS ist ENABLE+FORCE mit Policies nur für die
//    Rolle `fluvo_operator`, `fluvo_app` hat keinerlei Recht. Separat geprüft in
//    operator-isolation.db.test.ts.
//
// Tabellen je Restaurant, die der Betreiber-Bereich ueber alle Restaurants liest (ADR 0069, Nachtrag 2026-12-10), tragen
// `tenant_id`, aber ihre Lese-Policy gilt nur `fluvo_operator` und ist bewusst nicht an ein Restaurant gebunden. Fuer
// sie gilt statt der Zaehlung unten der Waechter `perTenantPolicyProblems` (genaue Ausdruecke und Rollen).
const OPERATOR_PER_TENANT = new Set<string>(
  Object.entries(OPERATOR_TABLE_GRANTS)
    .filter(([, grant]) => grant.kind === 'per_tenant')
    .map(([name]) => name.replace(/^public\./, '')),
);

const EXCEPTIONS = new Set<string>([
  'tenants',
  'streets',
  'operator_accounts',
  'operator_audit_log',
  'operator_price_list_versions',
]);

// Tenant-Tabellen, deren Zeilen `fluvo_app` loeschen darf: die Personendaten der Klasse a (ADR 0016 Punkt 3). Der
// Loeschweg entfernt sie hart als ganze Zeile, waehrend der Beleg bleibt; jede Loeschung steht im selben Schritt im
// Loeschregister und im Ereignisprotokoll (ADR 0066 Abschnitte 4 und 7, Migration 0048). Belege, Protokolle und
// Kassendaten bleiben ohne DELETE. Das Angebot mit Nummer (ADR 0070) ist eine kurzlebige Kopie der Klasse a: Es wird am
// Ende des Gespraechs oder nach Ablauf vom Aufraeum-Takt geloescht, ohne Register (ADR 0070, Abschnitt „Loeschweg“).
// Der Rueckruf-Zettel (ADR 0074) geht wie die Kundendaten ueber den Loeschweg mit Register.
const DELETABLE_PERSONAL_DATA = new Set<string>([
  'customers',
  'order_customer_details',
  'order_item_notes',
  'order_quotes',
  'callback_tickets',
]);

interface CatalogueRow {
  relname: string;
  has_tenant_id: boolean;
  relrowsecurity: boolean;
  relforcerowsecurity: boolean;
  policies: number;
  tenant_scoped_policies: number;
}

describe('RLS catalogue — every tenant table is sealed (fluvo_app)', () => {
  let migrator: Client;
  let rows: CatalogueRow[];

  beforeAll(async () => {
    migrator = await connectMigrator();
    const res = await migrator.query<{
      relname: string;
      has_tenant_id: boolean;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: string;
      tenant_scoped_policies: string;
    }>(
      `select c.relname,
              bool_or(a.attname = 'tenant_id') as has_tenant_id,
              bc.relrowsecurity,
              bc.relforcerowsecurity,
              (select count(*) from pg_policy p where p.polrelid = c.oid)::text as policies,
              -- Eine Policy, die tenant_id gar nicht erwaehnt, trennt keine Mandanten.
              (select count(*) from pg_policy p
                where p.polrelid = c.oid
                  and pg_get_expr(p.polqual, p.polrelid) like '%tenant_id%')::text as tenant_scoped_policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_roles ro on ro.oid = c.relowner and ro.rolname = 'fluvo_migrator'
         join pg_class bc on bc.oid = c.oid
         left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relkind in ('r', 'p')
        group by c.relname, bc.relrowsecurity, bc.relforcerowsecurity, c.oid
        order by c.relname`,
    );
    rows = res.rows.map((r) => ({
      relname: r.relname,
      has_tenant_id: r.has_tenant_id,
      relrowsecurity: r.relrowsecurity,
      relforcerowsecurity: r.relforcerowsecurity,
      policies: Number(r.policies),
      tenant_scoped_policies: Number(r.tenant_scoped_policies),
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('finds migrator-owned tables to check (catalogue is not empty)', () => {
    expect(rows.length).toBeGreaterThan(0);
  });

  it('every migrator-owned table without tenant_id is a documented exception', () => {
    const withoutTenantId = rows
      .filter((r) => !r.has_tenant_id)
      .map((r) => r.relname)
      .sort();
    // Jede Tabelle ohne tenant_id muss bewusst in EXCEPTIONS stehen — sonst ist sie entweder falsch
    // modelliert oder die Ausnahme fehlt. Begruendung je Ausnahme steht oben an EXCEPTIONS.
    expect(withoutTenantId).toEqual([...EXCEPTIONS].sort());
  });

  // Tabellengetrieben: eine Zusicherung je tenant-tragender Tabelle. Neue Tabellen erscheinen hier
  // automatisch, ohne dass der Test angefasst werden muss.
  it('every tenant table has RLS enabled, forced, at least one policy, and DELETE for fluvo_app only on personal data', async () => {
    const tenantTables = rows.filter((r) => r.has_tenant_id && !EXCEPTIONS.has(r.relname));
    expect(tenantTables.length).toBeGreaterThan(0);
    for (const row of tenantTables) {
      expect(row.relrowsecurity, `${row.relname}: relrowsecurity`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname}: relforcerowsecurity`).toBe(true);
      expect(row.policies, `${row.relname}: policy count`).toBeGreaterThanOrEqual(1);
      if (!OPERATOR_PER_TENANT.has(row.relname)) {
        expect(
          row.tenant_scoped_policies,
          `${row.relname}: policy references tenant_id`,
        ).toBeGreaterThanOrEqual(1);
      }
      expect(
        await hasTablePrivilege(migrator, row.relname, 'DELETE'),
        `${row.relname}: fluvo_app DELETE`,
      ).toBe(DELETABLE_PERSONAL_DATA.has(row.relname));
    }
  });

  it('every per-tenant operator table binds its policies to the restaurant and lets only the owner write', async () => {
    const tables = rows
      .filter((r) => r.has_tenant_id && OPERATOR_PER_TENANT.has(r.relname))
      .map((r) => r.relname);
    expect(tables).toEqual([...OPERATOR_PER_TENANT].sort());
    expect(await perTenantPolicyProblems(migrator, tables, PER_TENANT_TABLE_RULES)).toEqual([]);
  });

  // Ein Eintrag ohne Tabelle waere eine Erlaubnis, die niemand prueft.
  it('every table allowed to delete personal data exists and carries tenant_id', () => {
    const tenantTables = new Set(rows.filter((r) => r.has_tenant_id).map((r) => r.relname));
    expect([...DELETABLE_PERSONAL_DATA].filter((table) => !tenantTables.has(table))).toEqual([]);
  });

  it('tenants (the documented exception) still has RLS enabled, forced, and a policy', () => {
    const tenants = rows.find((r) => r.relname === 'tenants');
    expect(tenants).toBeDefined();
    expect(tenants?.relrowsecurity).toBe(true);
    expect(tenants?.relforcerowsecurity).toBe(true);
    expect(tenants?.policies).toBeGreaterThanOrEqual(1);
  });

  it('streets (the ADR-0029 exception) still has RLS enabled, forced, and a policy', () => {
    const streets = rows.find((r) => r.relname === 'streets');
    expect(streets).toBeDefined();
    expect(streets?.relrowsecurity).toBe(true);
    expect(streets?.relforcerowsecurity).toBe(true);
    expect(streets?.policies).toBeGreaterThanOrEqual(1);
  });
});
