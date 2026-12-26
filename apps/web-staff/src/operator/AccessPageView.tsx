import { useEffect, useId, useRef } from 'react';
import { Brand } from '../icons';
import type { AccessPage } from './access-path';

// Seiten rund um den Betreiber-Zugriff (ADR 0075): nach dem Ende des Zugriffs, wenn das Einlösen scheitert und wenn im
// Browser inzwischen ein anderer Zugriff läuft als in diesem Fenster. Kurz;
// die Abweisung ist für jede Ursache gleich und verrät nicht, ob es das Ticket gab. Fokus auf der Überschrift, der Titel
// des Tabs nennt die Seite. Dass auf dem Rechner nichts bleibt, sagt die Seite nicht zu: Das Aufräumen nach dem Ablauf
// kann scheitern (dann räumt der nächste Start mit dem Merker auf), und eine Seite nach gescheitertem Einlösen hat
// nichts aufzuräumen.
// Nach „Zugriff beenden“ mit geprüftem Rückweg (`returnTo`) steht die Seite nur kurz, bis die Kundenseite im
// Betreiber-Bereich lädt: Sie sagt, dass es zurückgeht, und bietet dieselbe Adresse als Link, falls der Wechsel
// ausbleibt. Endete der Zugriff von selbst, führt nur der Link zurück: Wer gerade tippte, soll erst lesen, was war.
// Ohne Rückweg — auch nach einem Neuladen, denn die Adresse liegt nur im Arbeitsspeicher — kein Link.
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
  other_access: {
    title: 'Dieses Fenster gilt nicht mehr',
    detail:
      'In diesem Browser läuft inzwischen ein anderer Zugriff oder eine andere Anmeldung. Was schon bestätigt war, ist gespeichert; ab jetzt führt dieses Fenster nichts mehr aus. „Neu laden und weiter“ öffnet, was jetzt im Browser läuft.',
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
// Der zweite Satz, weil auch Abgeschicktes ohne Antwort noch im Blatt steht: Es kann gespeichert sein.
const DISCARDED = 'Eine offene Eingabe wurde verworfen.';
const MAYBE_SAVED = 'War sie schon abgeschickt, im Betrieb nachsehen, ob sie gespeichert ist.';
const RETURN_LINK = 'Zur Seite des Betriebs im Betreiber-Bereich';
// Dasselbe in einem Fenster, dessen Zugriff nicht mehr der des Browsers ist: Die Übersicht gehörte dort womöglich schon
// einem anderen Betrieb.
const UNCLEAR_OTHER_DETAIL =
  'In diesem Browser läuft inzwischen ein anderer Zugriff oder eine andere Anmeldung. Eine frühere Bestellung aus diesem Fenster blieb ohne Bestätigung: In dem Betrieb, für den sie gedacht war, in der Übersicht nachsehen, ob sie angelegt ist, bevor sie noch einmal aufgenommen wird.';
// Was im Browser läuft, zeigt der Start der App; dieses Fenster entscheidet es nicht.
const CURRENT_LINK = 'Neu laden und weiter';

export function AccessPageView({
  page,
  returnTo,
  returning,
  inputDiscarded,
  orderUnclear = false,
}: {
  readonly page: AccessPage;
  readonly returnTo: string | null;
  readonly returning: boolean;
  readonly inputDiscarded: boolean;
  readonly orderUnclear?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const detailId = useId();
  const discardedId = useId();
  const { title, detail } = returning ? RETURNING : TEXT[page];
  const unclearDetail = page === 'other_access' ? UNCLEAR_OTHER_DETAIL : UNCLEAR_DETAIL;
  const link =
    returnTo !== null
      ? { href: returnTo, text: RETURN_LINK }
      : page === 'other_access'
        ? { href: '/', text: CURRENT_LINK }
        : null;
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
        <h1
          ref={headingRef}
          tabIndex={-1}
          aria-describedby={inputDiscarded ? `${discardedId} ${detailId}` : detailId}
        >
          {title}
        </h1>
        {inputDiscarded ? (
          <p id={discardedId}>
            <b>{DISCARDED}</b> {MAYBE_SAVED}
          </p>
        ) : null}
        <p id={detailId}>{orderUnclear ? unclearDetail : detail}</p>
        {link === null ? null : (
          <div className="empty__acts">
            <a className="btn btn--primary btn--big" href={link.href}>
              {link.text}
            </a>
          </div>
        )}
      </main>
    </div>
  );
}
