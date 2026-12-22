import type { ContractTerms } from '@fluvo/schemas';
import type { Client } from 'pg';

// Gemeinsame Stützen der Tests zum Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22): eine Fassung mit erkennbar
// erfundenen Beträgen, das Einfügen einer Zeile allein über die Datenbank und das Lesen der gespeicherten Zeilen. Die
// Spaltenliste steht hier bewusst wörtlich: Sie ist die Entscheidung, an der Schema, Tabelle und Rechte gemessen werden.
// Nicht in `index.ts`: Sie gehören nur zu den Tests von packages/db.

export const CONTRACT_TABLE = 'operator_contract_versions';

// Je Modul eine Preisspalte; leer heißt nicht gebucht.
export const CONTRACT_MODULE_COLUMNS = {
  base: 'base_price_cents',
  kitchen: 'kitchen_price_cents',
  kitchen_station: 'kitchen_station_price_cents',
  driver: 'driver_price_cents',
  website: 'website_price_cents',
  phone_ai: 'phone_ai_price_cents',
  whatsapp: 'whatsapp_price_cents',
} as const;

// Alle Spalten, die der Betreiber beim Anfügen setzt; die Anlagezeit setzt die Datenbank.
export const CONTRACT_INSERT_COLUMNS = [
  'tenant_id',
  'version_no',
  'valid_from',
  'status',
  'commission_rate_bp',
  'setup_fee_cents',
  'minimum_cents',
  ...Object.values(CONTRACT_MODULE_COLUMNS),
  'kitchen_station_count',
] as const;

// Gebucht mit Preis, gebucht für 0 und nicht gebucht stehen nebeneinander.
export function contractTerms(overrides: Partial<ContractTerms> = {}): ContractTerms {
  return {
    valid_from: '2026-12-01',
    status: 'active',
    commission_rate_bp: 123,
    setup_fee_cents: 7777,
    minimum_cents: 9999,
    modules: {
      base: { price_cents: 1111 },
      kitchen: { price_cents: 2222 },
      kitchen_station: { price_cents: 3333, count: 2 },
      driver: { price_cents: 0 },
      website: null,
      phone_ai: { price_cents: 5555 },
      whatsapp: null,
    },
    ...overrides,
  };
}

// Werte so, wie eine Zeile sie trägt. Nimmt auch Fassungen an, die das Schema ablehnt: Die Tests vergleichen genau das.
type LooseModule = { readonly price_cents?: unknown; readonly count?: unknown } | null | undefined;
export interface LooseTerms {
  readonly valid_from: unknown;
  readonly status: unknown;
  readonly commission_rate_bp: unknown;
  readonly setup_fee_cents: unknown;
  readonly minimum_cents: unknown;
  readonly modules: Readonly<Record<string, LooseModule>>;
}

export function contractRowValues(terms: LooseTerms): unknown[] {
  const priceOf = (module: string): unknown => terms.modules[module]?.price_cents ?? null;
  return [
    terms.valid_from,
    terms.status,
    terms.commission_rate_bp,
    terms.setup_fee_cents,
    terms.minimum_cents,
    ...Object.keys(CONTRACT_MODULE_COLUMNS).map(priceOf),
    terms.modules['kitchen_station']?.count ?? null,
  ];
}

const INSERT = `insert into ${CONTRACT_TABLE} (${CONTRACT_INSERT_COLUMNS.join(', ')})
  values (${CONTRACT_INSERT_COLUMNS.map((_, index) => `$${index + 1}`).join(', ')})`;

// Fügt eine Zeile allein über die Datenbank an, ohne die Funktion darüber.
export const insertContractRow = (
  client: Client,
  tenantId: string,
  versionNo: number,
  terms: LooseTerms = contractTerms(),
) => client.query(INSERT, [tenantId, versionNo, ...contractRowValues(terms)]);

export type StoredContractRow = Record<string, unknown> & {
  readonly tenant_id: string;
  readonly version_no: number;
  readonly row_version: string;
};

// Die Zeilen samt Zeilenversion: Jedes Schreiben, auch mit denselben Werten, gäbe ihnen eine neue.
export async function storedContractRows(
  client: Client,
  tenantIds: readonly string[],
): Promise<StoredContractRow[]> {
  const result = await client.query<StoredContractRow>(
    `select *, xmin::text as row_version from ${CONTRACT_TABLE}
      where tenant_id = any($1::uuid[])
      order by array_position($1::uuid[], tenant_id), version_no`,
    [tenantIds],
  );
  return result.rows;
}
