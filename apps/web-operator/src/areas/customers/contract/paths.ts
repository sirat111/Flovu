import { ContractVersionNoSchema } from '@fluvo/schemas/operator-contract';
import { OPERATOR_CUSTOMERS_PATH } from '@fluvo/schemas/operator-customers';
import { isTenantId } from '../api';

// Adressen unter der Seite eines Kunden. Name, Status, Datum und Beträge stehen nie in einer Adresse; eine Fassung
// heißt nach ihrer laufenden Nummer.

const CONTRACT = 'vertrag';
const NEW_VERSION = 'neu';

export function customerPagePath(tenantId: string): string {
  return `${OPERATOR_CUSTOMERS_PATH}/${tenantId}`;
}

export function newContractPath(tenantId: string): string {
  return `${customerPagePath(tenantId)}/${CONTRACT}/${NEW_VERSION}`;
}

export function contractVersionPath(tenantId: string, versionNo: number): string {
  return `${customerPagePath(tenantId)}/${CONTRACT}/${versionNo}`;
}

// Was unter `/kunden/<rest>` steht. `contract-unknown`: unter dem Vertrag, aber weder Formular noch Nummer; dafür
// braucht es keine Anfrage.
export type CustomerRoute =
  | { readonly kind: 'customer' }
  | { readonly kind: 'contract-new'; readonly tenantId: string }
  | { readonly kind: 'contract-version'; readonly tenantId: string; readonly versionNo: number }
  | { readonly kind: 'contract-unknown'; readonly tenantId: string };

// Nur die Schreibweise, in der die Seite verlinkt: ohne Vorzeichen und führende Null.
const VERSION_NO = /^[1-9]\d{0,9}$/;

function versionNoOf(part: string): number | null {
  if (!VERSION_NO.test(part)) return null;
  const parsed = ContractVersionNoSchema.safeParse(Number(part));
  return parsed.success ? parsed.data : null;
}

function isContract(parts: readonly string[]): boolean {
  return parts[1] === CONTRACT;
}

export function customerRouteOf(rest: string): CustomerRoute {
  const parts = rest.split('/');
  const [tenantId, , part, ...deeper] = parts;
  // Alles ohne gültige Kennung bleibt bei der Kundenseite, die „nicht gefunden“ sagt.
  if (tenantId === undefined || !isTenantId(tenantId) || !isContract(parts)) {
    return { kind: 'customer' };
  }
  if (part === undefined || deeper.length > 0) return { kind: 'contract-unknown', tenantId };
  if (part === NEW_VERSION) return { kind: 'contract-new', tenantId };
  const versionNo = versionNoOf(part);
  return versionNo === null
    ? { kind: 'contract-unknown', tenantId }
    : { kind: 'contract-version', tenantId, versionNo };
}

// Überschrift der Seite, bevor etwas geladen ist.
export function customerHeading(rest: string): string {
  return isContract(rest.split('/')) ? 'Vertrag' : 'Kunde';
}
