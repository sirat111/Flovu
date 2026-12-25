import type {
  VoiceCallEvent,
  VoiceCallEventRejection,
  VoiceFunctionCall,
  VoiceInboundDecision,
  VoiceInboundReading,
  VoiceProviderName,
} from '@fluvo/schemas';

// Der Adapter eines Telefon-Anbieters (Regel 10). Alles Anbieter-Eigene (Signatur, Feldnamen, woher die Rufnummer
// kommt) liegt hinter dieser Schnittstelle; Routen und Modul kennen nur die neutralen Formen aus `@fluvo/schemas`.

// Kopfzeilen einer Anfrage, wie Node sie liefert: eine Kopfzeile kann fehlen oder mehrfach vorkommen.
export type VoiceRequestHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

// Ein gelesenes Anruf-Ereignis mit dem Namen, den der Anbieter ihm gibt (`other`, wenn der Name nicht wie ein
// Ereignisname aussieht), und ob der Adapter den Namen kennt; oder der feste Grund, warum es unbrauchbar ist, samt gepruefter Anruf-ID, wenn es eine gibt.
// Beides darf in eine Logzeile; nichts davon ist ein Wert aus dem Gespraech. `ended_call`: Das unbrauchbare Ereignis war ein
// Ende mit lesbaren Kennungen; der Anruf ist also vorbei, auch wenn sich keine Dauer festhalten laesst.
export type VoiceCallEventReading =
  | {
      readonly ok: true;
      readonly name: string;
      readonly known: boolean;
      readonly event: VoiceCallEvent;
    }
  | {
      readonly ok: false;
      readonly reason: VoiceCallEventRejection;
      readonly call_id: string | null;
      readonly ended_call: {
        readonly provider_call_id: string;
        readonly provider_agent_id: string;
      } | null;
    };

export interface VoiceProvider {
  readonly name: VoiceProviderName;
  // Prueft die Signatur ueber die rohen Body-Bytes, bevor irgendetwas davon gelesen wird. Die Uhr kommt herein.
  verifyRequest(rawBody: Buffer, headers: VoiceRequestHeaders, now: Date): boolean;
  // Ein Anruf-Ereignis aus dem schon gelesenen JSON, mit Namen und Grund fuer die Logzeile.
  readCallEvent(body: unknown): VoiceCallEventReading;
  // Ein Funktionsaufruf der KI aus dem schon gelesenen JSON; `undefined`, wenn der Body nicht die erwartete Form hat.
  parseFunctionCall(body: unknown): VoiceFunctionCall | undefined;
  // Die Frage vor dem Abheben aus dem schon gelesenen JSON, ohne Rufnummer und ohne SIP-Kopfzeilen.
  readInboundCall(body: unknown): VoiceInboundReading;
  // Die Entscheidung als Antwort-Body in den Bytes, die der Anbieter erwartet.
  inboundResponse(decision: VoiceInboundDecision): string;
}
