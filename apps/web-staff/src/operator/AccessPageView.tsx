import { useEffect, useId, useRef } from 'react';
import { Brand } from '../icons';
import type { AccessPage } from './access-path';

// Seiten rund um den Betreiber-Zugriff (ADR 0075): nach dem Ende des Zugriffs und wenn das Einlösen scheitert. Kurz;
// die Abweisung ist für jede Ursache gleich und verrät nicht, ob es das Ticket gab. Fokus auf der Überschrift, der Titel
// des Tabs nennt die Seite. Dass auf dem Rechner nichts bleibt, sagt die Seite nicht zu: Das Aufräumen nach dem Ablauf
// kann scheitern (dann räumt der nächste Start mit dem Merker auf), und eine Seite nach gescheitertem Einlösen hat
// nichts aufzuräumen.
// Nach „Zugriff beenden“ mit geprüftem Rückweg (`returnTo`) steht die Seite nur kurz, bis die Kundenseite im
// Betreiber-Bereich lädt: Sie sagt, dass es zurückgeht, und bietet dieselbe Adresse als Link, falls der Wechsel
// ausbleibt. Ohne Rückweg — auch nach einem Neuladen, denn die Adresse liegt nur im Arbeitsspeicher — kein Link.
// Der Absatz beschreibt die Überschrift (`aria-describedby`): Der Fokus liegt auf ihr, und ein Vorleseprogramm liest so
// auch, dass es zurückgeht.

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

// Der Nutzer hat selbst beendet, auch wenn der Server den Zugriff da schon nicht mehr kannte.
const RETURNING = {
  title: 'Zugriff beendet',
  detail:
    'Der Betreiber-Zugriff auf diesen Betrieb ist beendet. Es geht zurück in den Betreiber-Bereich.',
} as const;
// Blieb beim Ende eine Anlage ohne Bestätigung, geht es nicht von selbst zurück: Den Ausgang zeigt nur der Betrieb.
const UNCLEAR_DETAIL =
  'Der Betreiber-Zugriff auf diesen Betrieb ist beendet. Eine Bestellung blieb ohne Bestätigung: In der Übersicht des Betriebs nachsehen, ob sie angelegt ist, bevor sie noch einmal aufgenommen wird.';
const RETURN_LINK = 'Zur Seite des Betriebs im Betreiber-Bereich';

export function AccessPageView({
  page,
  returnTo,
  orderUnclear = false,
}: {
  readonly page: AccessPage;
  readonly returnTo: string | null;
  readonly orderUnclear?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const detailId = useId();
  const { title, detail } = returnTo === null ? TEXT[page] : RETURNING;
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
        <h1 ref={headingRef} tabIndex={-1} aria-describedby={detailId}>
          {title}
        </h1>
        <p id={detailId}>{orderUnclear ? UNCLEAR_DETAIL : detail}</p>
        {returnTo === null ? null : (
          <div className="empty__acts">
            <a className="btn btn--primary btn--big" href={returnTo}>
              {RETURN_LINK}
            </a>
          </div>
        )}
      </main>
    </div>
  );
}
