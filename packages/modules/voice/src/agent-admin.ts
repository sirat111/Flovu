import type {
  AgentSpec,
  FallbackAgentSpec,
  VoiceAgentAdminError,
  VoiceProviderName,
} from '@fluvo/schemas';

// Verwaltung eines Agenten beim Telefon-Anbieter (Regel 10, ADR 0068), ohne Anbieter-Formen: anlegen, Entwurf schreiben,
// veröffentlichen, zurücklesen. Jedes Schreiben schickt den vollständigen Soll-Stand aus der `AgentSpec`, nie eine
// Teiländerung. Erwartbare Fehler kommen als Code zurück, nie geworfen und nie mit einem Text des Anbieters. Aufgerufen
// wird nur außerhalb einer Datenbank-Transaktion.

// Wo der Agent beim Anbieter liegt: Agent und sein Gesprächsablauf.
export interface VoiceAgentRef {
  readonly agentId: string;
  readonly flowId: string;
}

// Was beim Anlegen womöglich beim Anbieter liegen blieb: der Ablauf, wenn er sich nicht löschen ließ, und der Agent,
// wenn er bekannt ist. Mindestens eines von beiden.
export type VoiceAgentLeftovers =
  | { readonly flowId: string; readonly agentId?: string }
  | { readonly flowId?: undefined; readonly agentId: string };

export type VoiceAgentAdminFailure = {
  readonly ok: false;
  readonly error: VoiceAgentAdminError;
  // HTTP-Status der Antwort des Anbieters, wenn es eine gab; nur für Logzeilen.
  readonly httpStatus?: number;
  // Der Anbieter kann die Änderung trotzdem ausgeführt haben: Der Befehl kam an, aber die Antwort fehlt, ist unlesbar,
  // oder die Kontrolle danach scheiterte. Frist, Netz- und Serverfehler eines ändernden Aufrufs sind immer unklar, auch
  // ohne dieses Feld.
  readonly uncertain?: true;
  // Nur beim Anlegen: was beim Anbieter womöglich verwaist ist.
  readonly leftovers?: VoiceAgentLeftovers;
};

export interface WriteDraftOptions {
  // Frist in Millisekunden seit 1970: Ist sie vor einem ändernden Aufruf abgelaufen, wird nichts mehr geschrieben
  // (`timeout`). Lesende Aufrufe laufen weiter.
  readonly deadlineMs?: number;
}

export type VoiceAgentAdminResult<T extends object> =
  ({ readonly ok: true } & T) | VoiceAgentAdminFailure;

// Ergebnis der Prüfung, was beim Anbieter live ist. `foreign_publish`: Live ist nicht die veröffentlichte Version, die
// fluvo gebucht hat — eine neuere wurde außerhalb von fluvo veröffentlicht, oder die gebuchte ist gar nicht
// veröffentlicht. Weicht die Version selbst vom Soll ab: `verify_mismatch`; kennt der Anbieter den Agenten nicht:
// `not_found`.
export type VoiceAgentLiveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'foreign_publish' }
  | VoiceAgentAdminFailure;

// `S`: die Beschreibung des Agenten, nach der der Adapter baut; ohne Angabe die des Bestell-Agenten.
export interface VoiceAgentAdmin<S = AgentSpec> {
  readonly provider: VoiceProviderName;
  // Version der Vorlage, nach der dieser Adapter baut; steht im Abgleich-Stand und im Fingerabdruck.
  readonly templateVersion: number;
  // Die Namen der Karte passen nicht in die Anweisungen und fehlen dort ganz (ADR 0068 Nachtrag 2026-12-23).
  menuNamesLeftOut(spec: S): boolean;
  // Legt Ablauf und Agent als Entwurf an. Wird nie von selbst wiederholt.
  createAgent(spec: S): Promise<
    VoiceAgentAdminResult<{
      readonly agentId: string;
      readonly flowId: string;
      readonly draftVersion: number;
    }>
  >;
  // Schreibt den vollständigen Stand in den Entwurf; ist die neueste Version veröffentlicht, entsteht zuerst ein neuer.
  // Teilt der Entwurf etwas mit der veröffentlichten Version, das die laufenden Anrufe änderte, wird nichts geschrieben
  // (`live_flow_shared`). Zeigt der Agent auf einen anderen Ablauf: `verify_mismatch`.
  writeDraft(
    ref: VoiceAgentRef,
    spec: S,
    options?: WriteDraftOptions,
  ): Promise<VoiceAgentAdminResult<{ readonly draftVersion: number }>>;
  // Veröffentlicht genau diese Version und prüft danach, dass sie veröffentlicht ist; eine schon veröffentlichte wird
  // nicht erneut gesendet. Jeder Fehler, nachdem der Anbieter das Veröffentlichen angenommen haben kann (keine oder
  // unlesbare Antwort, Serverfehler, gescheiterte oder abweichende Prüfung danach), ist `uncertain`.
  publish(
    ref: VoiceAgentRef,
    version: number,
  ): Promise<VoiceAgentAdminResult<{ readonly publishedVersion: number }>>;
  // Gegenprobe: liest diese Version zurück und vergleicht, was gesendet wird; was fluvo nie setzt, muss fehlen oder leer
  // sein. Weicht etwas ab: `verify_mismatch`.
  readBack(
    ref: VoiceAgentRef,
    version: number,
    spec: S,
  ): Promise<VoiceAgentAdminResult<Record<never, never>>>;
  // Ist genau diese Version beim Anbieter veröffentlicht und zeigt auf den Ablauf dieses Agenten? Nur lesend, ohne
  // Vergleich mit dem Soll. Sonst `verify_mismatch`.
  checkPublished(
    ref: VoiceAgentRef,
    version: number,
  ): Promise<VoiceAgentAdminResult<Record<never, never>>>;
  // Prüft, was live ist, nur lesend: Keine neuere Version ist veröffentlicht, diese Version ist es, und sie liest sich
  // zurück wie die Gegenprobe. Ändert beim Anbieter nichts.
  checkLive(ref: VoiceAgentRef, publishedVersion: number, spec: S): Promise<VoiceAgentLiveResult>;
}

// Derselbe Port für den Notfall-Agenten: eigene Beschreibung mit der zweiten Nummer, eigene Vorlage.
export type VoiceFallbackAgentAdmin = VoiceAgentAdmin<FallbackAgentSpec>;
