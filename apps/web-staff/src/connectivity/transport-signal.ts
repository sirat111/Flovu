// Meldeweg der API-Schicht an den Verbindungszustand: jede Anfrage sagt, wie sie ausging. `answered`,
// sobald eine HTTP-Antwort unter 500 kam (auch 4xx); `server_error` bei 5xx (der Server ist gestört);
// `unreachable`, wenn fetch ohne Abbruch durch den Aufrufer ablehnt oder das eigene Zeitlimit greift. Ein
// Abbruch durch den Aufrufer sagt nichts über das Netz und wird nicht gemeldet. Die Meldung trägt nichts
// aus der Anfrage (keine Adresse, kein Inhalt). Ein werfender Zuhörer hält weder die übrigen noch die
// meldende Anfrage auf.

import { reportClientError } from '../error-report/client-error-report';

export type TransportEvent = 'answered' | 'unreachable' | 'server_error';

export interface TransportSignal {
  report(event: TransportEvent): void;
  // Liefert das Abmelden.
  subscribe(listener: (event: TransportEvent) => void): () => void;
}

export function createTransportSignal(): TransportSignal {
  const listeners = new Set<{ readonly listener: (event: TransportEvent) => void }>();
  return {
    report(event) {
      for (const entry of [...listeners]) {
        try {
          entry.listener(event);
        } catch (error) {
          // Ein Fehler im Zuhörer ist ein Programmfehler, aber kein Grund, die Anfrage scheitern zu
          // lassen: sichtbar in der Konsole, nur die Fehlerart (wie die Fehlergrenze), und gemeldet. Das
          // Melden läuft am Transport-Signal vorbei, ein werfender Zuhörer erzeugt also keine Schleife.
          console.error(
            'transport-listener-error',
            error instanceof Error ? error.name : 'unknown',
          );
          reportClientError('client.transport_listener', { error });
        }
      }
    },
    subscribe(listener) {
      // Eigener Eintrag je Anmeldung: zweimal derselbe Zuhörer meldet sich auch zweimal ab.
      const entry = { listener };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
  };
}
