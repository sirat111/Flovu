import {
  type PriceListTerms,
  PriceListDateSchema,
  PriceListTermsSchema,
  type StoredPriceListVersion,
  StoredPriceListVersionSchema,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendOperatorAudit } from './audit.js';
import type { OperatorTx } from './tx.js';

// Preisliste des Betreiber-Bereichs (ADR 0069): Fassungen mit „gueltig ab“, nur angefuegt, nie geaendert. Jede Zeile
// wird an der Grenze geprueft. Eine Zeile, die die Pruefung nicht besteht, ist unerwartet und wirft: Die CHECKs der
// Migration 0066 lassen keine zu.

interface PriceListRow {
  readonly id: unknown;
  readonly created_at: unknown;
  readonly valid_from: unknown;
  readonly commission_rate_bp: unknown;
  readonly setup_fee_cents: unknown;
  readonly base_price_cents: unknown;
  readonly kitchen_price_cents: unknown;
  readonly kitchen_station_price_cents: unknown;
  readonly driver_price_cents: unknown;
  readonly website_price_cents: unknown;
  readonly phone_ai_price_cents: unknown;
  readonly whatsapp_price_cents: unknown;
}

// Der Tag kommt als Text aus der Datenbank, unabhaengig von Zeitzone und Datumsform der Sitzung. Ueber ein `Date`
// laege er in der Ortszeit des Rechners und koennte um einen Tag verrutschen.
const COLUMNS = sql`id,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
  to_char(valid_from, 'YYYY-MM-DD') as valid_from,
  commission_rate_bp, setup_fee_cents, base_price_cents, kitchen_price_cents, kitchen_station_price_cents,
  driver_price_cents, website_price_cents, phone_ai_price_cents, whatsapp_price_cents`;

function versionOf(row: PriceListRow | undefined): StoredPriceListVersion {
  return StoredPriceListVersionSchema.parse({
    id: row?.id,
    created_at: row?.created_at,
    valid_from: row?.valid_from,
    commission_rate_bp: row?.commission_rate_bp,
    setup_fee_cents: row?.setup_fee_cents,
    module_prices_cents: {
      base: row?.base_price_cents,
      kitchen: row?.kitchen_price_cents,
      kitchen_station: row?.kitchen_station_price_cents,
      driver: row?.driver_price_cents,
      website: row?.website_price_cents,
      phone_ai: row?.phone_ai_price_cents,
      whatsapp: row?.whatsapp_price_cents,
    },
  });
}

export interface NewPriceListVersion {
  readonly terms: PriceListTerms;
  // Das handelnde Betreiber-Konto, fuer das Protokoll.
  readonly accountId: string;
  // Die zuletzt gesehene Fassung; `null` vor der ersten.
  readonly expectedVersionId: string | null;
}

export type AppendPriceListVersionResult =
  | { readonly ok: true; readonly version: StoredPriceListVersion }
  | { readonly ok: false; readonly error: 'conflict' };

// Die zuletzt angelegte Fassung, gleich ab wann sie gilt; `null` vor der ersten.
export async function latestPriceListVersionId(tx: OperatorTx): Promise<string | null> {
  const result = await tx.execute<{ id: unknown }>(
    sql`select id from operator_price_list_versions order by seq desc limit 1`,
  );
  return z
    .uuid()
    .nullable()
    .parse(result.rows[0]?.id ?? null);
}

// Fuegt eine Fassung und ihren Protokolleintrag an, beides in der Transaktion des Aufrufers. Alle Werte sind geprueft,
// bevor etwas geschrieben wird, und der Eintrag kommt zuerst: Danach kann nur noch die Datenbank ablehnen, und ihr
// Fehler verwirft die ganze Transaktion. So bleibt nie das eine ohne das andere, auch wenn ein Aufrufer den Fehler
// schluckt und festschreibt. Ob „gueltig ab“ vor heute liegt, prueft der Server mit seiner Uhr.
//
// Ist die zuletzt gesehene Fassung nicht mehr die letzte, ist es ein Konflikt und nichts wird geschrieben: Die Eingabe
// entstand auf altem Stand und naehme die Aenderung dazwischen zurueck. Anlegen geht nacheinander, damit zwei zugleich
// sich sehen (die Sperre wirkt nur unter `read committed`, der Vorgabe); anders als beim Vertrag gibt es keine Nummer
// je Fassung, an der sie sich traefen.
export async function appendPriceListVersion(
  tx: OperatorTx,
  version: NewPriceListVersion,
): Promise<AppendPriceListVersionResult> {
  const terms = PriceListTermsSchema.parse(version.terms);
  const prices = terms.module_prices_cents;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('operator_price_list_versions', 0))`,
  );
  if ((await latestPriceListVersionId(tx)) !== version.expectedVersionId)
    return { ok: false, error: 'conflict' };
  await appendOperatorAudit(tx, {
    action: 'operator.price_list_versioned',
    accountId: version.accountId,
    via: 'web',
  });
  const result = await tx.execute<PriceListRow>(
    sql`insert into operator_price_list_versions
          (valid_from, commission_rate_bp, setup_fee_cents, base_price_cents, kitchen_price_cents,
           kitchen_station_price_cents, driver_price_cents, website_price_cents, phone_ai_price_cents,
           whatsapp_price_cents)
        values (${terms.valid_from}, ${terms.commission_rate_bp}, ${terms.setup_fee_cents}, ${prices.base},
                ${prices.kitchen}, ${prices.kitchen_station}, ${prices.driver}, ${prices.website},
                ${prices.phone_ai}, ${prices.whatsapp})
        returning ${COLUMNS}`,
  );
  return { ok: true, version: versionOf(result.rows[0]) };
}

// Alle Fassungen: spaetestes „gueltig ab“ zuerst, bei gleichem Datum die zuletzt angelegte zuerst.
export async function listPriceListVersions(tx: OperatorTx): Promise<StoredPriceListVersion[]> {
  const result = await tx.execute<PriceListRow>(
    sql`select ${COLUMNS} from operator_price_list_versions v order by v.valid_from desc, v.seq desc`,
  );
  return result.rows.map(versionOf);
}

// Die Fassung, die an einem Tag gilt: das groesste „gueltig ab“ bis zu diesem Tag, bei gleichem Datum die zuletzt
// angelegte. `null` vor der ersten Fassung.
export async function findPriceListVersionOn(
  tx: OperatorTx,
  date: string,
): Promise<StoredPriceListVersion | null> {
  const on = PriceListDateSchema.parse(date);
  const result = await tx.execute<PriceListRow>(
    sql`select ${COLUMNS} from operator_price_list_versions v
         where v.valid_from <= ${on}::date order by v.valid_from desc, v.seq desc limit 1`,
  );
  return result.rows.length === 0 ? null : versionOf(result.rows[0]);
}
