import { z } from 'zod';
import type { VoiceProviderName } from './voice-call.js';

// Die Frage des Telefon-Anbieters vor dem Abheben und die Entscheidung des Servers darauf, ohne Anbieter-Namen
// (Regel 10). Nichts vom Anrufer, auch nicht, ob er eine Nummer uebermittelt (Regel 8). Kopfzeilen der SIP-Verbindung
// gehoeren nicht dazu; sie koennen die Nummer trotz Unterdrueckung tragen.

// Was der Server je Anruf entscheidet und an `voice_calls.webhook_decision` festhaelt: annehmen mit dem Bestell-Agenten,
// annehmen mit dem Notfall-Agenten, ablehnen, oder leer antworten (es nimmt der Agent an der Nummer ab).
export const VOICE_WEBHOOK_DECISIONS = [
  'accept_order',
  'accept_fallback',
  'reject',
  'empty',
] as const;
export const VoiceWebhookDecisionSchema = z.enum(VOICE_WEBHOOK_DECISIONS);
export type VoiceWebhookDecision = z.infer<typeof VoiceWebhookDecisionSchema>;

// Was bei ausgeschalteter KI und ausserhalb der Oeffnungszeit geschieht (Q15, Q83 offen): durchstellen ueber den
// Notfall-Agenten oder ablehnen.
export const VOICE_UNAVAILABLE_ACTIONS = ['transfer', 'reject'] as const;
export type VoiceUnavailableAction = (typeof VOICE_UNAVAILABLE_ACTIONS)[number];

// Der feste Grund einer Entscheidung, fuer Logzeile und Test.
export const VOICE_INBOUND_REASONS = [
  'blocked',
  'ai_inactive',
  'closed',
  'intake_device_unreachable',
  'flood_limit',
  'open',
  'transfer_phone_missing',
  'agent_missing',
  'agent_unpublished',
] as const;
export type VoiceInboundReason = (typeof VOICE_INBOUND_REASONS)[number];

// Die Frage vor dem Abheben in neutraler Form. `provider_agent_id` fehlt, wenn an der Nummer kein Agent haengt.
export interface VoiceInboundCall {
  readonly provider: VoiceProviderName;
  readonly provider_call_id: string;
  readonly provider_agent_id: string | null;
}

export type VoiceInboundReading =
  | { readonly ok: true; readonly call: VoiceInboundCall }
  | { readonly ok: false; readonly reason: 'malformed' };

// Die Variablen fuer den Bestell-Agenten, alles Texte: nur, was die Vorlage benutzt (Datensparsamkeit). `quote_id`
// beginnt leer, damit nie eine Nummer aus einem frueheren Stand bestellt wird. `transfer_number` ist die zweite Nummer
// des Restaurants (E.164) zum Durchstellen; sie fehlt, solange die veroeffentlichte Vorlage nicht selbst durchstellt, und
// gehoert nie in Log oder Meldung.
export interface VoiceInboundVariables {
  readonly quote_id: '';
  readonly transfer_number?: string;
}

// Jede Annahme nennt Agent und Version: die zuletzt gebuchte veroeffentlichte. Hat ein Agent keine
// (`agent_unpublished`), nimmt statt des Bestell-Agenten der Notfall-Agent an; fehlt sie auch ihm, bleibt die Antwort
// leer.
export type VoiceInboundDecision =
  | {
      readonly kind: 'accept_order';
      readonly reason: 'open';
      readonly agent_id: string;
      readonly agent_version: number;
      readonly variables: VoiceInboundVariables;
    }
  | {
      readonly kind: 'accept_fallback';
      readonly reason:
        | 'ai_inactive'
        | 'closed'
        | 'intake_device_unreachable'
        | 'flood_limit'
        | 'agent_unpublished';
      readonly agent_id: string;
      readonly agent_version: number;
    }
  | { readonly kind: 'reject'; readonly reason: 'blocked' | 'ai_inactive' | 'closed' }
  | {
      readonly kind: 'empty';
      readonly reason: 'transfer_phone_missing' | 'agent_missing' | 'agent_unpublished';
    };
