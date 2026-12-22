import type { LightMyRequestResponse } from 'fastify';
import { sql, withOperator } from '@fluvo/db/operator';
import { type Harness, type RequestOptions, send } from './billing-details-support.js';

// Stützen der Tests zu den Vertrags-Wegen (ADR 0069, Nachtrag 2026-12-22): eine Fassung mit erkennbar erfundenen
// Beträgen, Anfragen an `/api/operator/customers/:tenantId/contract` und der gespeicherte Zustand.

export type Terms = Record<string, unknown>;

export const MODULES = {
  base: { price_cents: 1111 },
  kitchen: { price_cents: 2222 },
  kitchen_station: { price_cents: 3333, count: 2 },
  driver: { price_cents: 0 },
  website: null,
  phone_ai: { price_cents: 5555 },
  whatsapp: null,
};

export const terms = (change: Terms = {}): Terms => ({
  valid_from: '2026-12-01',
  status: 'active',
  commission_rate_bp: 123,
  setup_fee_cents: 7777,
  minimum_cents: 9999,
  modules: MODULES,
  ...change,
});

export const appendBody = (tenantId: string, expectedVersionNo: number | null, value: Terms) => ({
  tenant_id: tenantId,
  expected_version_no: expectedVersionNo,
  terms: value,
});

export const readContract = (
  h: Harness,
  tenantId: string,
  options: RequestOptions = {},
): Promise<LightMyRequestResponse> => send(h, tenantId, { path: 'contract', ...options });

export const appendContract = (
  h: Harness,
  tenantId: string,
  expectedVersionNo: number | null,
  value: Terms,
  options: RequestOptions = {},
): Promise<LightMyRequestResponse> =>
  send(h, tenantId, {
    method: 'POST',
    path: 'contract',
    payload: JSON.stringify(appendBody(tenantId, expectedVersionNo, value)),
    ...options,
  });

// Alle Zeilen eines Kunden samt Zeilenversion, nach Nummer.
export async function storedVersions(tenantId: string): Promise<Record<string, unknown>[]> {
  const result = await withOperator((tx) =>
    tx.execute<Record<string, unknown>>(
      sql`select *, xmin::text as row_version from operator_contract_versions
           where tenant_id = ${tenantId} order by version_no`,
    ),
  );
  return result.rows;
}

export interface ContractAuditLine extends Record<string, unknown> {
  readonly customer_tenant_id: string | null;
  readonly via: string;
  readonly changed_fields: string[] | null;
  readonly whole_line: string;
}

// Nur die Zeilen zum Vertrag; die Anmeldung steht im selben Protokoll.
export async function contractAudit(accountId: string): Promise<ContractAuditLine[]> {
  const result = await withOperator((tx) =>
    tx.execute<ContractAuditLine>(
      sql`select customer_tenant_id, via, changed_fields, to_jsonb(l)::text as whole_line
            from operator_audit_log l
           where account_id = ${accountId} and action = 'operator.contract_versioned'
           order by seq`,
    ),
  );
  return result.rows;
}
