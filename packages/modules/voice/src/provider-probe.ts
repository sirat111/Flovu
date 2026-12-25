import type { VoiceAgentAdminError, VoiceProviderName } from '@fluvo/schemas';

// Antwortet der Telefon-Anbieter (Regel 10)? Eine billige, nur lesende Anfrage an seine Verwaltung, für das ganze Konto,
// nicht je Restaurant. Ein „ja“ heißt nicht, dass auch seine Telefonie läuft; ein „nein“ heißt sicher, dass etwas nicht
// stimmt. Zurück kommt nur ein Code, nie ein Text des Anbieters. Aufgerufen wird nur außerhalb einer Transaktion.

export type VoiceProviderCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: VoiceAgentAdminError;
      // HTTP-Status der Antwort, wenn es eine gab; nur für Logzeilen.
      readonly httpStatus?: number;
    };

export interface VoiceProviderProbe {
  readonly provider: VoiceProviderName;
  check(): Promise<VoiceProviderCheck>;
}
