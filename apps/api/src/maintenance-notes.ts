import type { FastifyRequest } from 'fastify';
import { fieldIssuesOf } from '@fluvo/schemas';

// Gemeinsame Bausteine der Lesewege: Fehlpflege einmal je Tenant loggen (Karte, Orte), und eine Antwort, die
// ihr Schema verletzt, ohne Werte aufklaeren (Karte, Orte, Strassen, Bestellungen). Danach antwortet die Route
// 500 ueber den Fehler-Handler.

// Wie viele Tenants sich die Entprellung merkt; der am laengsten nicht abgerufene faellt heraus.
const NOTED_TENANTS = 1000;

export type NoteDecision = 'log' | 'seen' | 'suppress_first' | 'suppressed';

// Merkt sich je Tenant, welche Pflege-Hinweise schon im Log stehen. Die Menge ist je Tenant gekappt:
// ein Restaurant mit sehr vielen Fehlern verdraengt nie die Hinweise der anderen. Ist sie voll, wird
// einmal je Tenant gemeldet, dass weitere Hinweise unterdrueckt sind.
export function createTenantNotes(
  perTenant: number,
): (tenantId: string, key: string) => NoteDecision {
  const tenants = new Map<string, { keys: Set<string>; overflowNoted: boolean }>();
  return (tenantId, key) => {
    let notes = tenants.get(tenantId);
    if (notes === undefined) {
      notes = { keys: new Set(), overflowNoted: false };
      if (tenants.size >= NOTED_TENANTS) {
        const oldest = tenants.keys().next();
        if (oldest.done !== true) tenants.delete(oldest.value);
      }
    }
    // Zuletzt abgerufener Tenant ans Ende, damit der am laengsten ruhende zuerst herausfaellt.
    tenants.delete(tenantId);
    tenants.set(tenantId, notes);
    if (notes.keys.has(key)) return 'seen';
    if (notes.keys.size < perTenant) {
      notes.keys.add(key);
      return 'log';
    }
    if (notes.overflowNoted) return 'suppressed';
    notes.overflowNoted = true;
    return 'suppress_first';
  };
}

// Je Leseweg ein eigenes Ereignis und ein eigener Text, damit das Log zeigt, welche Antwort betroffen war.
const INVALID_RESPONSE_TEXT = {
  invalid_menu_response: 'menu: response does not match the schema',
  invalid_delivery_response: 'delivery places: response does not match the schema',
  invalid_street_response: 'streets: response does not match the schema',
  invalid_response: 'order route: response does not match the schema',
  invalid_preview_response: 'order preview: response does not match the schema',
  invalid_day_summary_response: 'day summary: response does not match the schema',
  invalid_day_closing_response: 'day closing: response does not match the schema',
  invalid_staff_response: 'staff: response does not match the schema',
  invalid_callback_response: 'callback tickets: response does not match the schema',
  invalid_live_response: 'live state: response does not match the schema',
  invalid_privacy_response: 'privacy search: response does not match the schema',
  invalid_session_response: 'session: response does not match the schema',
} as const;
export type InvalidResponseEvent = keyof typeof INVALID_RESPONSE_TEXT;

// Aufklaerbar ohne Werte: nur Tenant, Routen-Muster und je Problem Feldpfad und Zod-Code — nie der Wert
// selbst (z. B. ein Artikelname).
export function logInvalidResponse(
  request: FastifyRequest,
  event: InvalidResponseEvent,
  tenantId: string,
  error: Parameters<typeof fieldIssuesOf>[0],
): void {
  request.log.error(
    {
      event,
      tenant_id: tenantId,
      route: request.routeOptions.url,
      issues: fieldIssuesOf(error),
    },
    INVALID_RESPONSE_TEXT[event],
  );
}
