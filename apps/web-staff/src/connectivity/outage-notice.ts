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

const PAPER = 'Neue Bestellungen solange auf Papier aufnehmen.';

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
const ENTERING_NOTICE: Record<'offline' | 'degraded', OutageNotice> = {
  degraded: {
    ...NOTICE.degraded,
    detail: `Der Start lädt, sobald der Server wieder antwortet. ${PAPER}`,
  },
  offline: {
    ...NOTICE.offline,
    detail: `Der Start lädt, sobald wieder Internet da ist. ${PAPER}`,
  },
};

export function enteringOutageNoticeOf(connection: ConnectionStatus): OutageNotice | null {
  return connection === 'offline' || connection === 'degraded'
    ? ENTERING_NOTICE[connection]
    : outageNoticeOf(connection);
}

// Kurzansagen für Vorleser beim Wechsel der Verbindung — dieselben Sätze in der Hülle und davor.
const OFFLINE_SAID = 'Keine Verbindung — auf Papier aufnehmen.';
const DEGRADED_SAID = 'Server gestört — auf Papier aufnehmen.';
export const BACK_SAID = 'Verbindung wieder da.';

export function outageSaid(connection: 'offline' | 'degraded'): string {
  return connection === 'degraded' ? DEGRADED_SAID : OFFLINE_SAID;
}
