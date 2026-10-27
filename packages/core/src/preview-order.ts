import { sql, type Tx } from '@fluvo/db';
import type { OrderPreviewResponse, OrderQuoteDraft } from '@fluvo/schemas';
import { expectsContactName } from './contact-name-rule.js';
import { createOrderVerdict, quoteOrder } from './order-quote.js';
import { TENANT } from './sql-helpers.js';

// Vorschau fuer die Annahme (ADR 0040): dieselbe Rechnung und dasselbe Urteil wie `createOrder`, nur
// lesend. Die Vorschau ist Hinweis — `createOrder` rechnet beim Anlegen neu. Zeitzone aus dem Tenant,
// Uhr hereingereicht; beides nie vom Aufrufer.

// Antwort-Form der Vorschau aus dem Schema (eine Definition); das Urteil ohne die eingefrorene
// Bestellung, die steht schon in der Rechnung.
export type OrderPreview = OrderPreviewResponse;

type TenantPreviewRow = { timezone: string; require_name_takeaway: boolean };

// Nur als einziger Aufruf einer eigenen Transaktion verwenden: sie wird hier auf „nur lesen" gestellt,
// danach scheitert jedes Schreiben in derselben Transaktion.
export async function previewOrder(
  tx: Tx,
  draft: OrderQuoteDraft,
  now: Date,
): Promise<OrderPreview> {
  // Die Datenbank selbst verbietet in dieser Transaktion jedes Schreiben (25006), nicht nur der Code.
  await tx.execute(sql`set transaction read only`);
  const tenantRes = await tx.execute<TenantPreviewRow>(
    sql`select timezone, require_name_takeaway from tenants where id = ${TENANT}`,
  );
  const tenant = tenantRes.rows[0];
  if (tenant === undefined) {
    throw new Error('previewOrder: Tenant-Einstellungen nicht lesbar (kein Tenant-Kontext?)');
  }
  const quote = await quoteOrder(tx, draft, tenant.timezone, now);
  const verdict = createOrderVerdict(quote);
  return {
    quote,
    verdict: verdict.ok ? { ok: true } : { ok: false, error: verdict.error },
    contact_name_expected: expectsContactName(draft.order_type, tenant.require_name_takeaway),
  };
}
