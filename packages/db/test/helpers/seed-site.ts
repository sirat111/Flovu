import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';

// Test-Seeds der Auftritts-Adressen (`site_hosts`, ADR 0078 Punkt 2) als Eigentuemer-Rolle unter dem Tenant der Zeile,
// damit die RLS-Policy aktiv bleibt — so wie Migration und Seed Adressen eintragen. Die Rechnernamen sind erfunden und
// je Aufruf neu, weil ein Name ueber alle Restaurants hoechstens einmal vorkommt und sich Testdateien in derselben
// Datenbank sonst stoeren.

// Ein erfundener, eindeutiger Namensteil (Kleinbuchstaben und Ziffern), z. B. `beispiel-pizza-3f2a9c1b04d7`.
export function fakeSiteLabel(prefix: string): string {
  return `${prefix}-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

export async function seedSiteHost(
  migrator: Client,
  tenantId: string,
  host: string,
): Promise<{ readonly id: string; readonly host: string }> {
  const id = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`insert into site_hosts (id, tenant_id, host) values ($1, $2, $3)`, [
      id,
      tenantId,
      host,
    ]);
  });
  return { id, host };
}

// Alle Adressen eines Restaurants, gelesen als Eigentuemer unter dessen Tenant.
export async function siteHostsOf(migrator: Client, tenantId: string): Promise<readonly string[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ host: string }>(
      'select host from site_hosts where tenant_id = $1 order by host',
      [tenantId],
    );
    return res.rows.map((row) => row.host);
  });
}
