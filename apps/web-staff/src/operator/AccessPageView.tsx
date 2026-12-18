import { useEffect, useRef } from 'react';
import { Brand } from '../icons';
import type { AccessPage } from './access-path';

// Seiten rund um den Betreiber-Zugriff (ADR 0075): nach dem Ende des Zugriffs und wenn das Einlösen scheitert. Kurz,
// ohne Weg zurück in den Betreiber-Bereich (der liegt unter einem anderen Rechnernamen). Die Abweisung ist für jede
// Ursache gleich und verrät nicht, ob es das Ticket gab. Fokus auf der Überschrift, der Titel des Tabs nennt die Seite.
// Dass auf dem Rechner nichts bleibt, sagt die Seite nicht zu: Das Aufräumen nach dem Ablauf kann scheitern (dann
// räumt der nächste Start mit dem Merker auf), und eine Seite nach gescheitertem Einlösen hat nichts aufzuräumen.

const TEXT: Readonly<Record<AccessPage, { readonly title: string; readonly detail: string }>> = {
  rejected: {
    title: 'Zugriff nicht möglich',
    detail:
      'Der Weg in diesen Betrieb hat nicht geklappt. Im Betreiber-Bereich neu „In den Betrieb gehen“ wählen.',
  },
  too_many: {
    title: 'Zu viele Versuche',
    detail:
      'Bitte ein paar Minuten warten und dann im Betreiber-Bereich neu „In den Betrieb gehen“ wählen.',
  },
  disruption: {
    title: 'Zugriff gerade gestört',
    detail:
      'Der Zugriff ließ sich wegen einer Störung nicht öffnen. Bitte später im Betreiber-Bereich neu beginnen.',
  },
  ended: {
    title: 'Zugriff beendet',
    detail:
      'Der Betreiber-Zugriff auf diesen Betrieb ist beendet. Das Fenster kann geschlossen werden.',
  },
  expired: {
    title: 'Zugriff beendet',
    detail:
      'Der Betreiber-Zugriff ist abgelaufen oder wurde vom Server beendet. Das Fenster kann geschlossen werden.',
  },
};

export function AccessPageView({ page }: { readonly page: AccessPage }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { title, detail } = TEXT[page];
  useEffect(() => {
    headingRef.current?.focus();
    document.title = `${title} · flovu`;
    return () => {
      document.title = 'flovu';
    };
  }, [title]);
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand area={null} />
      </header>
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          {title}
        </h1>
        <p>{detail}</p>
      </main>
    </div>
  );
}
