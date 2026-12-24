import {
  OperatorCustomerAccessResponseSchema,
  OperatorCustomerResponseSchema,
  OperatorCustomersResponseSchema,
  type OperatorCustomer,
  type OperatorCustomerAccessBody,
  type OperatorCustomerAccessResponse,
} from '@fluvo/schemas/operator-customers';
import { readReply } from '@fluvo/schemas/read-reply';
import { send } from '../../session/api';

// Die Wege des Bereichs Kunden: Liste, ein Kunde, Ticket für dessen Betrieb. Jede Antwort wird an der Grenze gegen ihr
// Schema geprüft; was nicht passt, gilt als nicht verfügbar. Fehler werden zum Ergebnis und nie geloggt: Eine Antwort
// kann Namen tragen.

const CUSTOMERS_PATH = '/api/operator/customers';

// `signed-out`: Der Server kennt die Sitzung nicht mehr. `unavailable`: Netz oder Server haben nichts Verwertbares
// gesagt.
export type CustomersResult =
  | { readonly kind: 'ok'; readonly customers: readonly OperatorCustomer[] }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export type CustomerResult =
  // `canEnter`: Der Server bietet den Weg in den Betrieb an; `hasContract`: den Vertrag je Kunde.
  | LoadedCustomer
  | { readonly kind: 'not-found' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export interface LoadedCustomer {
  readonly kind: 'ok';
  readonly customer: OperatorCustomer;
  readonly canEnter: boolean;
  readonly hasContract: boolean;
}

export async function loadCustomers(signal: AbortSignal): Promise<CustomersResult> {
  const reply = await send(CUSTOMERS_PATH, { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorCustomersResponseSchema, reply.body);
  return parsed.success
    ? { kind: 'ok', customers: parsed.data.customers }
    : { kind: 'unavailable' };
}

// Kennung in der Schreibweise, in der die Liste sie verlinkt. Alles andere ist kein Kunde und geht nicht an den
// Server; so gelangt nichts Fremdes in die Adresse einer Anfrage.
const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isTenantId(value: string): boolean {
  return TENANT_ID.test(value);
}

export async function loadCustomer(tenantId: string, signal: AbortSignal): Promise<CustomerResult> {
  if (!isTenantId(tenantId)) return { kind: 'not-found' };
  const reply = await send(`${CUSTOMERS_PATH}/${tenantId}`, { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status === 404) return { kind: 'not-found' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorCustomerResponseSchema, reply.body);
  // Eine Antwort über einen anderen Kunden wird nicht gezeigt.
  if (!parsed.success || parsed.data.customer.tenant_id !== tenantId)
    return { kind: 'unavailable' };
  const { customer, can_enter: canEnter = false, has_contract: hasContract = false } = parsed.data;
  return { kind: 'ok', customer, canEnter, hasContract };
}

// `not-found`: Den Weg gibt es für diesen Kunden nicht (mehr).
export type EntryResult =
  | { readonly kind: 'ok'; readonly entry: OperatorCustomerAccessResponse }
  | { readonly kind: 'wrong-code' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

// Fragt mit dem Code ein Einmal-Ticket für den Betrieb des Kunden an. Das Ticket steht nur im Ergebnis.
export async function requestEntry(
  tenantId: string,
  code: string,
  signal: AbortSignal,
): Promise<EntryResult> {
  if (!isTenantId(tenantId)) return { kind: 'not-found' };
  const body: OperatorCustomerAccessBody = { code };
  const reply = await send(
    `${CUSTOMERS_PATH}/${tenantId}/access`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    signal,
  );
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status === 404) return { kind: 'not-found' };
  if (reply?.status === 422) return { kind: 'wrong-code' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = readReply(OperatorCustomerAccessResponseSchema, reply.body);
  return parsed.success ? { kind: 'ok', entry: parsed.data } : { kind: 'unavailable' };
}
