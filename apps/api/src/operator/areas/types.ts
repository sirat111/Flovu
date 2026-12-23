import type { OperatorSession } from '@fluvo/core/operator-auth';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

export interface OperatorAreaOptions {
  // Die Uhr der Wege, von aussen hereingereicht.
  readonly now: () => Date;
  // Rechnungsdaten je Kunde (`FLOVU_OPERATOR_BILLING_DETAILS`, ADR 0069, Nachtrag 2026-12-16). Ein Bereich mit eigenem
  // Schalter hängt immer in `OPERATOR_AREAS` und bietet seine Wege nur an, wenn der Schalter an ist; aus antwortet er
  // dadurch wie ein unbekannter Weg.
  readonly billingDetails: boolean;
  // Vertrag je Kunde (`FLOVU_OPERATOR_CONTRACT`, ADR 0069, Nachtrag 2026-12-22), nach derselben Regel.
  readonly contract: boolean;
  // Der Weg in den Betrieb eines Kunden; fehlt er, ist der Zugriff aus (ADR 0075 Nachtrag 2026-12-14 Punkt 4).
  readonly customerAccess?: CustomerAccessEntry;
}

// Ein Bereich des Betreiber-Teils (Kunden, Abrechnung, ...), nicht zu verwechseln mit dem
// Betriebsbereich `OperatorArea` aus `env.ts`: ein Fastify-Plugin mit seinen Wegen, in eigener Datei.
// Er prueft die Sitzung nicht selbst; das Konto der Anfrage liefert `operatorSessionOf`. Der Typ liegt hier statt in
// `routes.ts`, damit die Bereiche die Wege-Datei nicht importieren, die sie einhaengt.
export type OperatorAreaPlugin = FastifyPluginAsync<OperatorAreaOptions>;

export type CustomerAccessOutcome =
  | { readonly ok: true; readonly ticket: string; readonly redeemUrl: string }
  | { readonly ok: false; readonly reason: 'wrong_code' | 'session_ended' | 'key_mismatch' };

export interface CustomerAccessEntry {
  // Prueft den Code der Sitzung und stellt ein Einmal-Ticket fuer genau dieses Restaurant aus.
  readonly enter: (
    request: FastifyRequest,
    session: OperatorSession,
    entry: { readonly tenantId: string; readonly code: string },
  ) => Promise<CustomerAccessOutcome>;
}
