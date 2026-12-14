import {
  OperatorCustomerResponseSchema,
  OperatorCustomersResponseSchema,
  type OperatorCustomer,
} from '@fluvo/schemas/operator-customers';
import { send } from '../../session/api';

// Die beiden Lesewege der Kundenliste. Jede Antwort wird an der Grenze gegen ihr Schema geprüft; was nicht passt,
// gilt als nicht verfügbar. Fehler werden zum Ergebnis und nie geloggt: Eine Antwort kann Namen tragen.

const CUSTOMERS_PATH = '/api/operator/customers';

// `signed-out`: Der Server kennt die Sitzung nicht mehr. `unavailable`: Netz oder Server haben nichts Verwertbares
// gesagt.
export type CustomersResult =
  | { readonly kind: 'ok'; readonly customers: readonly OperatorCustomer[] }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export type CustomerResult =
  | { readonly kind: 'ok'; readonly customer: OperatorCustomer }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export async function loadCustomers(signal: AbortSignal): Promise<CustomersResult> {
  const reply = await send(CUSTOMERS_PATH, { method: 'GET' }, signal);
  if (reply?.status === 401) return { kind: 'signed-out' };
  if (reply?.status !== 200) return { kind: 'unavailable' };
  const parsed = OperatorCustomersResponseSchema.safeParse(reply.body);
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
  const parsed = OperatorCustomerResponseSchema.safeParse(reply.body);
  // Eine Antwort über einen anderen Kunden wird nicht gezeigt.
  if (!parsed.success || parsed.data.customer.tenant_id !== tenantId)
    return { kind: 'unavailable' };
  return { kind: 'ok', customer: parsed.data.customer };
}
