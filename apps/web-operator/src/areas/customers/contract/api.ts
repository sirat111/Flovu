import {
  OperatorContractAppendedResponseSchema,
  OperatorContractErrorSchema,
  OperatorContractResponseSchema,
  type OperatorAppendContractBody,
  type OperatorContractResponse,
} from '@fluvo/schemas/operator-contract';
import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';
import type { PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { readReply } from '@fluvo/schemas/read-reply';
import { send } from '../../../session/api';
import { loadVersionOn } from '../../price-list/api';
import { isTenantId, loadCustomer } from '../api';

// Die beiden Wege des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22). Jede Antwort wird an der Grenze gegen ihr
// Schema geprüft; eine Antwort über einen anderen Kunden gilt als nicht verfügbar. Fehler werden zum Ergebnis und nie
// geloggt: Eine Antwort trägt Beträge.

const contractWay = (tenantId: string): string => `/api/operator/customers/${tenantId}/contract`;

export type ContractResult =
  | { readonly kind: 'ok'; readonly contract: OperatorContractResponse }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export async function loadContract(tenantId: string, signal: AbortSignal): Promise<ContractResult> {
  if (!isTenantId(tenantId)) return { kind: 'not-found' };
  const reply = await send(contractWay(tenantId), { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status === 404) return { kind: 'not-found' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorContractResponseSchema, reply.body);
  if (!parsed.success || parsed.data.tenant_id !== tenantId) return { kind: 'unavailable' };
  return { kind: 'ok', contract: parsed.data };
}

// `conflict`: Inzwischen gibt es eine neuere Fassung. `rejected`: Der Server hat abgelehnt, es gibt keine neue
// Fassung. `unclear`: Niemand hat gesagt, ob sie entstanden ist.
export type AppendResult =
  | { readonly kind: 'created'; readonly versionNo: number }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unclear' };

// Ablehnungen, bevor der Server etwas schreibt: Eingabe, Herkunft, unbekannter Kunde, Größe und Art des Inhalts. 409
// entscheidet der Grund in der Antwort.
const REFUSALS: readonly number[] = [400, 403, 404, 413, 415];

export async function appendContract(body: OperatorAppendContractBody): Promise<AppendResult> {
  if (!isTenantId(body.tenant_id)) return { kind: 'rejected' };
  const reply = await send(contractWay(body.tenant_id), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (reply === null) return { kind: 'unclear' };
  if (reply.status === 401) return { kind: 'signed-out' };
  if (reply.status === 201) {
    const parsed = readReply(OperatorContractAppendedResponseSchema, reply.body);
    return parsed.success && parsed.data.tenant_id === body.tenant_id
      ? { kind: 'created', versionNo: parsed.data.version_no }
      : { kind: 'unclear' };
  }
  if (REFUSALS.includes(reply.status)) return { kind: 'rejected' };
  if (reply.status !== 409) return { kind: 'unclear' };
  const refusal = readReply(OperatorContractErrorSchema, reply.body);
  if (!refusal.success) return { kind: 'unclear' };
  return refusal.data.error === 'version_conflict' ? { kind: 'conflict' } : { kind: 'rejected' };
}

// Was eine Seite unter dem Vertrag braucht: den Kunden für seinen Namen und den Vertrag. Bietet der Server den Vertrag
// nicht an, wird er gar nicht erst angefragt (`no-contract`).
export type ContractPageResult =
  | {
      readonly kind: 'ok';
      readonly customer: OperatorCustomer;
      readonly contract: OperatorContractResponse;
    }
  | { readonly kind: 'customer-not-found' }
  | { readonly kind: 'no-contract' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export async function loadContractPage(
  tenantId: string,
  signal: AbortSignal,
): Promise<ContractPageResult> {
  const customer = await loadCustomer(tenantId, signal);
  if (customer.kind === 'not-found') return { kind: 'customer-not-found' };
  if (customer.kind !== 'ok') return customer;
  if (!customer.hasContract) return { kind: 'no-contract' };
  const contract = await loadContract(tenantId, signal);
  if (contract.kind === 'not-found') return { kind: 'no-contract' };
  if (contract.kind !== 'ok') return contract;
  return { kind: 'ok', customer: customer.customer, contract: contract.contract };
}

// Die Preisliste am heutigen Tag des Servers. Ist sie nicht ladbar, bleibt das Formular trotzdem nutzbar.
export type TodayList =
  | { readonly kind: 'ok'; readonly version: PriceListTerms | null }
  | { readonly kind: 'unavailable' };

export type FormPageResult =
  | (Extract<ContractPageResult, { readonly kind: 'ok' }> & { readonly todayList: TodayList })
  | Exclude<ContractPageResult, { readonly kind: 'ok' }>;

export async function loadFormPage(tenantId: string, signal: AbortSignal): Promise<FormPageResult> {
  const page = await loadContractPage(tenantId, signal);
  if (page.kind !== 'ok') return page;
  const list = await loadVersionOn(page.contract.today, signal);
  if (list.kind === 'signed-out') return list;
  const todayList: TodayList =
    list.kind === 'ok' ? { kind: 'ok', version: list.version } : { kind: 'unavailable' };
  return { ...page, todayList };
}
