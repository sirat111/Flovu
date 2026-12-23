import { describe, expect, it } from 'vitest';
import {
  commandBlockedReason,
  enteringOutageNoticeOf,
  outageNoticeOf,
  outageSaid,
  pageOutageNoticeOf,
} from './outage-notice';

// Störungshinweis vor der Anmeldung (Anmeldeseite, Start, „Anmeldung läuft“, Einrichten): gestört und
// offline mit dem Weg auf Papier, „wird geprüft“ als kurzer Zwischenstand, online nichts. Erneut
// versuchen hilft in keinem dieser Zustände: offline/gestört lädt die App nach der Rückkehr selbst neu,
// „wird geprüft“ entscheidet gleich die Prüfung.

describe('outageNoticeOf', () => {
  it('nennt bei gestörtem Server die Störung und den Weg auf Papier', () => {
    expect(outageNoticeOf('degraded')).toEqual({
      title: 'Server gestört.',
      detail:
        'Anmelden geht erst wieder, wenn der Server antwortet. Neue Bestellungen solange auf Papier aufnehmen.',
      retryUseful: false,
    });
  });

  it('nennt ohne Verbindung den Weg auf Papier', () => {
    expect(outageNoticeOf('offline')).toEqual({
      title: 'Keine Verbindung.',
      detail:
        'Anmelden geht erst wieder mit Internet. Neue Bestellungen solange auf Papier aufnehmen.',
      retryUseful: false,
    });
  });

  it('sagt während der Prüfung nur, dass geprüft wird', () => {
    expect(outageNoticeOf('checking')).toEqual({
      title: 'Verbindung wird geprüft — einen Moment.',
      detail: null,
      retryUseful: false,
    });
  });

  it('hat online keinen Hinweis', () => {
    expect(outageNoticeOf('online')).toBeNull();
  });
});

// Nach gelungener Anmeldung lädt nur der Start nicht: der Satz sagt, wann er lädt, nicht „Anmelden geht
// erst wieder …“.
describe('enteringOutageNoticeOf', () => {
  it('nennt bei gestörtem Server und ohne Verbindung, wann der Start lädt', () => {
    expect(enteringOutageNoticeOf('degraded')).toEqual({
      title: 'Server gestört.',
      detail:
        'Der Start lädt, sobald der Server wieder antwortet. Neue Bestellungen solange auf Papier aufnehmen.',
      retryUseful: false,
    });
    expect(enteringOutageNoticeOf('offline')).toEqual({
      title: 'Keine Verbindung.',
      detail:
        'Der Start lädt, sobald wieder Internet da ist. Neue Bestellungen solange auf Papier aufnehmen.',
      retryUseful: false,
    });
  });

  it('gleicht während der Prüfung und online dem allgemeinen Hinweis', () => {
    expect(enteringOutageNoticeOf('checking')).toEqual(outageNoticeOf('checking'));
    expect(enteringOutageNoticeOf('online')).toBeNull();
  });
});

// Warum Befehle der Übersicht gesperrt sind: offline und gestört mit eigenem Text (ADR 0045), sonst keine
// Sperre. Bons druckt fluvo noch nicht, deshalb „auf Papier“ statt „auf dem Bon“.
describe('commandBlockedReason', () => {
  it('nennt offline den Weg auf Papier', () => {
    expect(commandBlockedReason('offline')).toBe(
      'Offline: auf Papier festhalten und nach der Rückkehr hier nachtragen.',
    );
  });

  it('nennt bei gestörtem Server die Störung statt „Offline“', () => {
    expect(commandBlockedReason('degraded')).toBe(
      'Server gestört: auf Papier festhalten und nach der Rückkehr hier nachtragen.',
    );
  });

  it.each(['online', 'checking'] as const)('sperrt bei „%s“ nichts', (connection) => {
    expect(commandBlockedReason(connection)).toBeNull();
  });
});

// Der Weg auf Papier ist eine Anweisung an das Personal; im Betreiber-Zugriff (ADR 0075) fehlt er überall.
describe('ohne den Weg auf Papier', () => {
  it.each(['offline', 'degraded'] as const)(
    'nennt bei „%s“ den Ausfall und was wieder geht',
    (connection) => {
      const reason = commandBlockedReason(connection, false);
      const page = pageOutageNoticeOf(connection, '12:05', false);
      const bare = pageOutageNoticeOf(connection, null, false);
      const said = outageSaid(connection, false);

      expect(reason).toMatch(/Ändern geht erst wieder/);
      expect(page?.detail).toBe('Angezeigt ist der Stand von 12:05.');
      expect(bare?.detail).not.toBe('');
      expect(said).not.toBe('');
      expect([reason, page?.detail, bare?.detail, said].join(' ')).not.toMatch(/Papier|nachtragen/);
    },
  );

  it('sperrt online nichts', () => {
    expect(commandBlockedReason('online', false)).toBeNull();
  });
});
