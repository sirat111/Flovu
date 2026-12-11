import type {
  VoiceCallHistoryEntry,
  VoiceCallHistoryError,
  VoiceProviderName,
} from '@fluvo/schemas';

// Die Anrufliste beim Telefon-Anbieter (Regel 10), nur lesend und ohne Anbieter-Formen: alle Anrufe der genannten
// Agenten, deren Beginn im Zeitraum liegt, aelteste zuerst. Eintraege anderer Agenten kommen nie zurueck; der Aufrufer
// prueft trotzdem selbst, wem ein Eintrag gehoert. Erwartbare Fehler kommen als Code zurueck, nie geworfen und nie mit
// einem Text des Anbieters. Aufgerufen wird nur ausserhalb einer Datenbank-Transaktion.

export interface ListCallsInput {
  readonly agentIds: readonly string[];
  // Grenzen des Beginns, beide eingeschlossen.
  readonly from: Date;
  readonly to: Date;
}

export type VoiceCallHistoryResult =
  | {
      readonly ok: true;
      readonly calls: readonly VoiceCallHistoryEntry[];
      // Die Liste ist laenger als die Obergrenze des Adapters: `calls` sind nur die aeltesten. Der Aufrufer muss das
      // melden oder den Rest mit einem spaeteren Beginn nachholen; still gekuerzt wird nie.
      readonly truncated: boolean;
      // Eintraege, die sich nicht lesen liessen und fehlen; nur wenn es welche gab. Der Aufrufer meldet das.
      readonly invalid?: number;
    }
  | {
      readonly ok: false;
      readonly error: VoiceCallHistoryError;
      // HTTP-Status der Antwort des Anbieters, wenn es eine gab; nur fuer Logzeilen.
      readonly httpStatus?: number;
    };

export interface VoiceCallHistory {
  readonly provider: VoiceProviderName;
  listCalls(input: ListCallsInput): Promise<VoiceCallHistoryResult>;
}
