import type { ConnectionStatus } from './connectivity';

// Störungshinweis vor der Anmeldung (Anmeldeseite, Start, „Anmeldung läuft“, Einrichten; ADR 0013,
// ADR 0045): offline und gestört mit dem Weg auf Papier, „wird geprüft“ als kurzer Zwischenstand, online
// keiner. „Erneut versuchen“ hilft in keinem dieser Zustände: nach offline/gestört lädt die App bei der
// Rückkehr selbst neu, und während der Prüfung entscheidet gleich deren Ergebnis.

export interface OutageNotice {
  readonly title: string;
  readonly detail: string | null;
  readonly retryUseful: boolean;
}

export const PAPER = 'Neue Bestellungen solange auf Papier aufnehmen.';

const NOTICE: Record<Exclude<ConnectionStatus, 'online'>, OutageNotice> = {
  degraded: {
    title: 'Server gestört.',
    detail: `Anmelden geht erst wieder, wenn der Server antwortet. ${PAPER}`,
    retryUseful: false,
  },
  offline: {
    title: 'Keine Verbindung.',
    detail: `Anmelden geht erst wieder mit Internet. ${PAPER}`,
    retryUseful: false,
  },
  checking: {
    title: 'Verbindung wird geprüft — einen Moment.',
    detail: null,
    retryUseful: false,
  },
};

export function outageNoticeOf(connection: ConnectionStatus): OutageNotice | null {
  return connection === 'online' ? null : NOTICE[connection];
}

// Nach gelungener Anmeldung lädt nur der Start nicht: hier sagt der Hinweis, wann er lädt.
const START_LOADS: Record<'offline' | 'degraded', string> = {
  degraded: 'Der Start lädt, sobald der Server wieder antwortet.',
  offline: 'Der Start lädt, sobald wieder Internet da ist.',
};
const ENTERING_NOTICE: Record<'offline' | 'degraded', OutageNotice> = {
  degraded: { ...NOTICE.degraded, detail: `${START_LOADS.degraded} ${PAPER}` },
  offline: { ...NOTICE.offline, detail: `${START_LOADS.offline} ${PAPER}` },
};

export function enteringOutageNoticeOf(connection: ConnectionStatus): OutageNotice | null {
  return connection === 'offline' || connection === 'degraded'
    ? ENTERING_NOTICE[connection]
    : outageNoticeOf(connection);
}

// Beim Start im Betreiber-Zugriff (ADR 0075): angemeldet ist der Betreiber schon, und der Weg auf Papier ist eine
// Anweisung an das Personal.
export function accessStartNoticeOf(connection: ConnectionStatus): OutageNotice | null {
  return connection === 'offline' || connection === 'degraded'
    ? { ...NOTICE[connection], detail: START_LOADS[connection] }
    : outageNoticeOf(connection);
}

// Nach der Anmeldung (Übersicht, „Heute“): Titel und der Schritt zum Papier, dazu der Satz zum
// angezeigten Stand. Eine Quelle, damit die Seiten nicht auseinanderlaufen.
export const PAPER_STEP =
  'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.';
export const SHOWN_STATE = 'Angezeigt ist der letzte geladene Stand.';
// Beschreibung zu einem gescheiterten Neuladen bei stehender Liste (Übersicht und „Heute“).
export const RELOAD_FAILED_DETAIL = `Neu laden hat nicht geklappt. ${SHOWN_STATE}`;

// Warum Befehle der Übersicht gesperrt sind (ADR 0013, ADR 0045). Es heißt „auf Papier“, nicht „auf dem
// Bon“ wie im Prototyp: fluvo druckt noch keine Bons. „Wird geprüft“ sperrt nichts, das entscheidet sich
// gleich.
const COMMANDS_PAPER = 'auf Papier festhalten und nach der Rückkehr hier nachtragen.';
const COMMAND_BLOCKED_REASON: Record<'offline' | 'degraded', string> = {
  offline: `Offline: ${COMMANDS_PAPER}`,
  degraded: `Server gestört: ${COMMANDS_PAPER}`,
};

// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier: Der ist eine Anweisung an das Personal.
const COMMAND_BLOCKED_REASON_NO_PAPER: Record<'offline' | 'degraded', string> = {
  offline: 'Offline: Ändern geht erst wieder mit Verbindung.',
  degraded: 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.',
};

export function commandBlockedReason(
  connection: ConnectionStatus,
  withPaper = true,
): string | null {
  if (connection !== 'offline' && connection !== 'degraded') return null;
  return (withPaper ? COMMAND_BLOCKED_REASON : COMMAND_BLOCKED_REASON_NO_PAPER)[connection];
}

// Der Grund für Zeilen und Jetzt-Leiste steht als ein Schritt in der Papier-Meldung über der Liste, nicht
// an jeder Zeile; die Meldung nennt den Ausfall schon im Titel. Es gibt sie je Seite nur einmal, deshalb
// eine feste ID. Die Knöpfe zeigen nur auf den Anfang des Schritts: beim Durchtabben hörte der Vorleser
// sonst jedes Mal den ganzen Satz.
export const COMMANDS_BLOCKED_SHORT = 'Statuswechsel gehen gerade nicht';
export const COMMANDS_BLOCKED_REST = `: ${COMMANDS_PAPER}`;
export const COMMANDS_BLOCKED_ID = 'commands-blocked-short';

export function outageTitle(connection: 'offline' | 'degraded'): string {
  return NOTICE[connection].title;
}

// Hinweis einer Seite in der Hülle, die nur zeigt („Heute“): offline oder gestört der Weg auf Papier,
// sonst keiner. „Wird geprüft“ zeigt sie nicht; das entscheidet sich gleich. Ist ein Neuladen gescheitert,
// nennt der Hinweis den Stand der angezeigten Liste (`shownAt`, Uhrzeit in der Zeitzone des Restaurants)
// — ein Kasten statt eines zweiten. Im Betreiber-Zugriff ohne den Weg auf Papier.
export function pageOutageNoticeOf(
  connection: ConnectionStatus,
  shownAt: string | null = null,
  withPaper = true,
): OutageNotice | null {
  if (connection !== 'offline' && connection !== 'degraded') return null;
  const shown = shownAt === null ? null : `Angezeigt ist der Stand von ${shownAt}.`;
  const detail = withPaper
    ? [PAPER_STEP, shown].filter((text) => text !== null).join(' ')
    : (shown ?? 'Es wird nachgeladen, sobald die Verbindung wieder da ist.');
  return { title: NOTICE[connection].title, detail, retryUseful: false };
}

// Kurzansagen für Vorleser beim Wechsel der Verbindung — dieselben Sätze in der Hülle und davor.
const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
export const BACK_SAID = 'Verbindung wieder da.';

export function outageSaid(connection: 'offline' | 'degraded', withPaper = true): string {
  if (!withPaper) return outageTitle(connection);
  return connection === 'degraded' ? DEGRADED_SAID : OFFLINE_SAID;
}
