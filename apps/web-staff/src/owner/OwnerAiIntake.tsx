import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { AiIntakeState } from '@fluvo/schemas';
import type { AiIntakeApi } from '../api/ai-intake';
import { AiIntakeChoices } from '../ai-intake/AiIntakeChoices';
import { aiIntakeText } from '../ai-intake/ai-intake-text';
import { useAiIntake, useRetry, type AiIntakeLoad } from '../ai-intake/use-ai-intake';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { BackIcon, ClockIcon, NoteIcon, OfflineIcon, PhoneIcon } from '../icons';
import { withoutReload } from '../link-click';
import { useWriteLock, PageAccessReason } from '../operator/write-lock';
import { formatClock } from '../orders/format';
import { pathForOwnerView } from '../view-url';
import './owner.css';

// Seite „KI und Annahmestopp“ des Inhabers (Prototyp inhaber-ki), bisher nur An/Aus der KI-Annahme (FA-13, Q15): oben
// der Zustand als die eine große Sache, darunter die Wahl. Die KI nimmt nur ab, wenn sie eingeschaltet ist und das
// Restaurant geöffnet hat; das entscheidet der Server, die Seite zeigt nur seinen Stand. „Wann nimmt die KI ab?“
// (Modus, Sekunden, Tastencode) und der Annahmestopp haben noch kein Backend und stehen als „Noch nicht da“.

export interface OwnerAiIntakeProps {
  readonly api: AiIntakeApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Ändert er sich (etwa die Serverzeit der aufgefrischten Sitzung), wird der Stand neu gelesen. „Heute/morgen“ und
  // „Stand von“ richten sich nach der Serverzeit der Antwort, nicht nach ihm.
  readonly refreshKey: string;
  readonly onSessionExpired: () => void;
  readonly onShowOverview: () => void;
}

const WAVE = (
  <svg className="wave" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
    <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
    <circle cx="60" cy="92" r="6" />
    <circle cx="104" cy="92" r="6" />
    <circle cx="148" cy="92" r="6" />
  </svg>
);

// Läuft die KI, die Welle wie auf der Übersicht; sonst ein Symbol, das den Zustand ohne Farbe trägt.
function nowSymbol(state: AiIntakeState): ReactNode {
  if (state.decision === 'active') return WAVE;
  return (
    <span className="ai-intake__ic">
      {state.decision === 'closed' ? <ClockIcon /> : <PhoneIcon />}
    </span>
  );
}

function StandNote({
  connection,
  load,
  timezone,
}: {
  readonly connection: ConnectionStatus;
  readonly load: AiIntakeLoad;
  readonly timezone: string;
}) {
  if (load.kind !== 'ready') return null;
  const stand = `Angezeigt ist der Stand von ${formatClock(load.loadedAt.toISOString(), timezone)}.`;
  if (isOffline(connection)) {
    return (
      <div className="note note--error" role="status">
        <OfflineIcon />
        <div>
          <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
          <span>
            {stand}{' '}
            {connection === 'offline'
              ? 'Umschalten geht erst wieder mit Verbindung.'
              : 'Umschalten geht erst wieder, wenn der Server antwortet.'}
          </span>
        </div>
      </div>
    );
  }
  return load.reloadFailed ? (
    <div className="note note--warning" role="status">
      <NoteIcon />
      <div>
        <b>Neu laden hat nicht geklappt</b>
        <span>{stand}</span>
      </div>
    </div>
  ) : null;
}

function NotYetPanel({ title, sub }: { readonly title: string; readonly sub: string }) {
  const id = useId();
  return (
    <section className="panel" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className="panel__hint">{sub}</p>
      <p className="ai-intake__soon">Noch nicht da</p>
    </section>
  );
}

export function OwnerAiIntake({
  api,
  connection,
  timezone,
  refreshKey,
  onSessionExpired,
  onShowOverview,
}: OwnerAiIntakeProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const nowId = useId();
  const intake = useAiIntake({ api, connection, timezone, onSessionExpired, refreshKey });
  const { load } = intake;
  const retry = useRetry(intake, headingRef);
  // Im Betreiber-Zugriff gibt es kein Ausschalten, auch nicht ohne gelesenen Stand.
  const lock = useWriteLock();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const text =
    load.kind === 'ready' ? aiIntakeText(load.state, timezone, load.loadedAt.getTime()) : null;

  return (
    <div className="owner-page">
      <main className="page">
        <div className="page__title">
          <a
            className="btn page__back"
            href={pathForOwnerView('overview')}
            onClick={withoutReload(onShowOverview)}
          >
            <BackIcon />
            Übersicht
          </a>
          <h1 ref={headingRef} tabIndex={-1}>
            KI und Annahmestopp
          </h1>
        </div>
        <PageAccessReason detail="KI und Annahmestopp kannst du ansehen, aber nicht ändern." />
        {load.kind === 'ready' && text !== null ? (
          <section className="now now--calm" aria-labelledby={nowId}>
            {nowSymbol(load.state)}
            <div className="now__what">
              <b id={nowId}>{text.title}</b>
              <span>{text.detail}</span>
            </div>
          </section>
        ) : null}
        <StandNote connection={connection} load={load} timezone={timezone} />
        {load.kind === 'loading' ? (
          <section className="panel">
            <p className="panel__hint" role="status">
              Einen Moment…
            </p>
          </section>
        ) : null}
        {load.kind === 'failed' ? (
          <div className="note note--error" role="status">
            <NoteIcon />
            <div>
              <b>Der Stand der KI lädt gerade nicht.</b>
              <span>
                {connection === 'offline'
                  ? 'Er kommt, sobald wieder Verbindung da ist.'
                  : connection === 'degraded'
                    ? 'Der Server ist gestört. Der Stand kommt, sobald er wieder antwortet.'
                    : `Bitte noch einmal laden.${lock === null ? ' Ausschalten geht trotzdem.' : ''}`}
              </span>
            </div>
            {isOffline(connection) ? null : (
              <div className="note__acts">
                <button type="button" className="btn" onClick={retry}>
                  Erneut versuchen
                </button>
              </div>
            )}
          </div>
        ) : null}
        <div className="page__grid">
          <AiIntakeChoices intake={intake} />
          <NotYetPanel
            title="Wann nimmt die KI ab?"
            sub="Nach Sekunden, sofort oder nur das Personal, mit Tastencode des Telefonanbieters."
          />
          <NotYetPanel
            title="Annahmestopp"
            sub="Keine Lieferung mehr oder gar nichts mehr, nur für neue Bestellungen."
          />
        </div>
      </main>
    </div>
  );
}
