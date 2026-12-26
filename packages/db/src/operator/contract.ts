import {
  type ContractTerms,
  ContractTermsSchema,
  ContractVersionNoSchema,
  type StoredContractVersion,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendOperatorAudit } from './audit.js';
import type { OperatorTx } from './tx.js';
import { withOperatorCustomer } from './with-operator-customer.js';

// Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22): Fassungen lesen und auf der zuletzt gesehenen Nummer anfügen.
// Geändert oder gelöscht wird nie; welcher Kunde, hält die Datenbank an die Transaktion gebunden. Beträge gehören in
// keine Logzeile und nie ins Protokoll; dort stehen nur Konto und Kunde.

// `tenant_id` ist die Kennung aus dem Verzeichnis, nicht die angefragte. Spätestes „gültig ab“ zuerst, bei gleichem
// Datum die höchste Nummer.
export type ContractReading =
  | { readonly state: 'unknown_customer' }
  | {
      readonly state: 'known';
      readonly tenant_id: string;
      readonly versions: readonly StoredContractVersion[];
    };

interface ContractRow {
  readonly version_no: unknown;
  readonly created_at: unknown;
  readonly valid_from: unknown;
  readonly status: unknown;
  readonly commission_rate_bp: unknown;
  readonly setup_fee_cents: unknown;
  readonly minimum_cents: unknown;
  readonly base_price_cents: unknown;
  readonly kitchen_price_cents: unknown;
  readonly kitchen_station_price_cents: unknown;
  readonly kitchen_station_count: unknown;
  readonly driver_price_cents: unknown;
  readonly website_price_cents: unknown;
  readonly phone_ai_price_cents: unknown;
  readonly whatsapp_price_cents: unknown;
}

// Leere Spalte heißt nicht gebucht; ein Preis von 0 heißt gebucht und kostenlos.
const booked = (price: unknown) => (price === null ? null : { price_cents: price });

// Gelesenes wird geprüft wie Eingegebenes: Eine Zeile, die das Schema nicht trägt, ist ein Fehler und wirft.
function versionOf(row: ContractRow): StoredContractVersion {
  const stations =
    row.kitchen_station_price_cents === null
      ? null
      : { price_cents: row.kitchen_station_price_cents, count: row.kitchen_station_count };
  return {
    version_no: ContractVersionNoSchema.parse(row.version_no),
    created_at: z.iso.datetime().parse(row.created_at),
    terms: ContractTermsSchema.parse({
      valid_from: row.valid_from,
      status: row.status,
      commission_rate_bp: row.commission_rate_bp,
      setup_fee_cents: row.setup_fee_cents,
      minimum_cents: row.minimum_cents,
      modules: {
        base: booked(row.base_price_cents),
        kitchen: booked(row.kitchen_price_cents),
        kitchen_station: stations,
        driver: booked(row.driver_price_cents),
        website: booked(row.website_price_cents),
        phone_ai: booked(row.phone_ai_price_cents),
        whatsapp: booked(row.whatsapp_price_cents),
      },
    }),
  };
}

// Ausgangspunkt ist das Verzeichnis der Restaurants: Nur so ist ein Kunde ohne Vertrag von einem unbekannten zu trennen.
export async function readContractVersions(
  tx: OperatorTx,
  tenantId: string,
): Promise<ContractReading> {
  const known = await tx.execute<{ tenant_id: unknown }>(
    sql`select tenant_id from tenant_directory where tenant_id = ${tenantId}`,
  );
  const row = known.rows[0];
  if (row === undefined) return { state: 'unknown_customer' };
  const readId = z.uuid().parse(row.tenant_id);
  const result = await tx.execute<ContractRow>(
    sql`select version_no, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
               to_char(valid_from, 'YYYY-MM-DD') as valid_from, status, commission_rate_bp, setup_fee_cents,
               minimum_cents, base_price_cents, kitchen_price_cents, kitchen_station_price_cents,
               kitchen_station_count, driver_price_cents, website_price_cents, phone_ai_price_cents,
               whatsapp_price_cents
          from operator_contract_versions
         where tenant_id = ${readId}
         order by valid_from desc, version_no desc`,
  );
  return { state: 'known', tenant_id: readId, versions: result.rows.map(versionOf) };
}

export interface AppendContractVersionInput {
  readonly accountId: string;
  readonly tenantId: string;
  // Die zuletzt gesehene Nummer; `null` vor der ersten Fassung.
  readonly expectedVersionNo: number | null;
  readonly terms: ContractTerms;
  // Nur bei einer Kündigung: Fassungen, die danach beginnen, werden mit gekündigt.
  readonly cancelLater?: true;
}

export type AppendContractVersionResult =
  | { readonly ok: true; readonly version_no: number }
  | { readonly ok: false; readonly error: 'unknown_customer' | 'conflict' | 'later_versions' };

const CONFLICT = { ok: false, error: 'conflict' } as const;

// Fassung und Protokollzeile entstehen in einer Transaktion. Eine Nummer, die nicht die letzte ist, ist ein Konflikt,
// auch bei gleichem Inhalt: Ein doppelter Klick schriebe sonst eine Fassung, die niemand löschen kann. Zwei gleichzeitige
// Anfügen treffen sich an der Nummer; das zweite wartet und bekommt einen Konflikt statt eines Fehlers.
//
// Eine Kündigung bleibt eine: Beginnt danach noch eine nicht gekündigte Fassung, gälte der Vertrag ab dann von selbst
// wieder. Ohne `cancelLater` wird deshalb nichts geschrieben; damit entsteht für jeden solchen Tag in derselben
// Transaktion eine gekündigte Fassung mit denselben Werten, die spätere mit der höchsten Nummer. Ein Neubeginn ist eine
// Fassung, die jemand nach der Kündigung anlegt.
//
// Der Typ verlangt geprüfte Angaben; geprüft wird trotzdem hier: Ungültiges ist ein Fehler im aufrufenden Code und
// wirft, bevor etwas geschrieben wird.
export async function appendContractVersion(
  input: AppendContractVersionInput,
): Promise<AppendContractVersionResult> {
  const { accountId, tenantId } = input;
  const expectedVersionNo = ContractVersionNoSchema.nullable().parse(input.expectedVersionNo);
  const terms = ContractTermsSchema.parse(input.terms);
  if (input.cancelLater === true && terms.status !== 'cancelled')
    throw new Error('contract: only a cancellation cancels later versions');
  return withOperatorCustomer(tenantId, async (tx) => {
    const reading = await readContractVersions(tx, tenantId);
    if (reading.state === 'unknown_customer') return { ok: false, error: 'unknown_customer' };
    const { versions } = reading;
    const latestNo = versions.reduce(
      (highest, version) => Math.max(highest, version.version_no),
      0,
    );
    if (latestNo !== (expectedVersionNo ?? 0)) return CONFLICT;
    const later = terms.status === 'cancelled' ? livingAfter(versions, terms.valid_from) : [];
    if (later.length > 0 && input.cancelLater !== true)
      return { ok: false, error: 'later_versions' };
    const added = [terms, ...later.map((each) => ({ ...each, status: 'cancelled' as const }))];
    for (const [index, next] of added.entries()) {
      const versionNo = await insertVersion(tx, tenantId, latestNo + 1 + index, next);
      if (versionNo === null) {
        if (index === 0) return CONFLICT;
        // Die erste neue Nummer hält jede andere Anfrage auf; ist eine spätere vergeben, stimmt etwas nicht. Werfen
        // nimmt die Kündigung zurück, statt sie halb stehen zu lassen.
        throw new Error('contract: a later version number was already taken');
      }
      await appendOperatorAudit(tx, {
        action: 'operator.contract_versioned',
        accountId,
        customerTenantId: tenantId,
        via: 'web',
      });
    }
    return { ok: true, version_no: latestNo + added.length };
  });
}

// Was nach einem Tag beginnt und nicht gekündigt ist, frühester Tag zuerst. Je Tag zählt nur die höchste Nummer, die
// anderen sind ersetzt; `versions` nennt sie zuerst.
function livingAfter(versions: readonly StoredContractVersion[], day: string): ContractTerms[] {
  const byDay = new Map<string, ContractTerms>();
  for (const { terms } of versions) {
    if (terms.valid_from > day && !byDay.has(terms.valid_from)) byDay.set(terms.valid_from, terms);
  }
  return [...byDay.values()].filter((terms) => terms.status !== 'cancelled').reverse();
}

// `null`, wenn eine andere Anfrage dieselbe Nummer inzwischen angelegt hat. Die Anlagezeit setzt die Datenbank.
async function insertVersion(
  tx: OperatorTx,
  tenantId: string,
  versionNo: number,
  terms: ContractTerms,
): Promise<number | null> {
  const { modules } = terms;
  const result = await tx.execute<{ version_no: unknown }>(
    sql`insert into operator_contract_versions
          (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, minimum_cents,
           base_price_cents, kitchen_price_cents, kitchen_station_price_cents, kitchen_station_count,
           driver_price_cents, website_price_cents, phone_ai_price_cents, whatsapp_price_cents)
        values (${tenantId}, ${versionNo}, ${terms.valid_from}, ${terms.status}, ${terms.commission_rate_bp},
                ${terms.setup_fee_cents}, ${terms.minimum_cents}, ${modules.base.price_cents},
                ${modules.kitchen?.price_cents ?? null}, ${modules.kitchen_station?.price_cents ?? null},
                ${modules.kitchen_station?.count ?? null}, ${modules.driver?.price_cents ?? null},
                ${modules.website?.price_cents ?? null}, ${modules.phone_ai?.price_cents ?? null},
                ${modules.whatsapp?.price_cents ?? null})
        on conflict (tenant_id, version_no) do nothing
        returning version_no`,
  );
  const row = result.rows[0];
  return row === undefined ? null : ContractVersionNoSchema.parse(row.version_no);
}
