import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useInOperatorAccess } from '../operator/write-lock';
import { RELOAD_SOON_TEXT, UpdateStatusContext, useUpdateNotes } from '../pwa/AppVersionNote';
import { reloadApp } from '../pwa/reload-app';
import { useWorkHolds } from '../pwa/work-holds';
import { focusUnlessElsewhere } from './part-focus';

// Ein nachgeladener Teil der App kam nicht an: ohne Netz, oder weil der Server nach einer Auslieferung nur noch die
// Dateien der neuen Fassung hat. Die Ansicht sagt es, statt weiß zu bleiben, und verlangt nach der neuen Fassung; die
// kommt dann ohne Ruhefrist, aber nie über eine offene Eingabe hinweg. „Neu laden“ von Hand gibt es aus demselben Grund
// nur, wenn nichts offen ist.

const CUT_TEXT: Readonly<Record<'offline' | 'degraded', string>> = {
  offline: 'Keine Verbindung.',
  degraded: 'Der Server ist gestört.',
};
const RETURN_TEXT: typeof CUT_TEXT = {
  offline: 'Die Seite lädt, sobald wieder Internet da ist.',
  degraded: 'Die Seite lädt, sobald der Server wieder antwortet.',
};
const CHECKING_TEXT = 'Die Verbindung wird geprüft. Danach lädt die Seite von selbst.';
const WAITING_TEXT = 'Eine neue Fassung der App ist da. Sie lädt, sobald nichts mehr offen ist.';
const RETRY_TEXT = 'Bitte noch einmal versuchen. Neu laden geht erst, wenn nichts mehr offen ist.';
const RETRY_OR_RELOAD_TEXT = 'Bitte noch einmal versuchen. Hilft das nicht, die App neu laden.';
// Beides steht nicht auf dieser Seite; ohne den Hinweis bliebe das Warten unerklärt.
const openHint = (where: string) =>
  `Offen ist noch etwas in der ${where}: eine klingelnde Bestellung, eine Eingabe oder „Übergaben nachgetragen“.`;

// Eine Live-Region liest nur vor, was sich in ihr ändert: Sie steht erst leer da und füllt sich dann.
export const SAY_DELAY_MS = 600;

export interface PartMissingProps {
  readonly title: string;
  // In einer Ansicht mit eigener Überschrift steht die Meldung darunter.
  readonly heading?: 'h1' | 'h3';
  readonly connection: ConnectionStatus;
  // Was in der Zwischenzeit von Hand geht: Am Telefon wartet vielleicht jemand. Nicht im Betreiber-Zugriff.
  readonly meanwhile?: string;
  // Wo zu sehen ist, was ein Neuladen noch aufhält.
  readonly openIn: 'Übersicht' | 'Annahme';
  readonly onRetry: () => void;
}

function useAnythingOpen(): boolean {
  const holds = useWorkHolds();
  return useSyncExternalStore(holds.subscribe, holds.isHeld);
}

// Der nächste Schritt für Vorleser. Den Titel hört, wer den Fokus hier hat, schon mit der Überschrift.
function useSaid(title: string, step: string | null, heard: () => boolean): string {
  const [said, setSaid] = useState('');
  const heardRef = useRef(heard);
  useEffect(() => {
    heardRef.current = heard;
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      if (step === null) setSaid('');
      else setSaid(heardRef.current() ? step : `${title} ${step}`);
    }, SAY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [title, step]);
  return said;
}

export function PartMissing({
  title,
  heading: Heading = 'h1',
  connection,
  meanwhile,
  openIn,
  onRetry,
}: PartMissingProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Nach jedem Zeichnen: Verschwindet ein Knopf, auf dem der Fokus stand, geht er auf die Überschrift.
  useEffect(() => focusUnlessElsewhere(headingRef.current));

  const update = useContext(UpdateStatusContext);
  useEffect(() => update?.needNewVersion(), [update]);

  // Ist die Verbindung wieder da, lädt die Seite von selbst; „wird geprüft“ gehört noch zur Störung.
  const online = connection === 'online';
  const cut = connection === 'offline' || connection === 'degraded' ? connection : null;
  const wasOnlineRef = useRef(online);
  useEffect(() => {
    if (online && !wasOnlineRef.current) onRetry();
    wasOnlineRef.current = online;
  }, [online, onRetry]);

  const { waiting, reloadSoon } = useUpdateNotes();
  const anythingOpen = useAnythingOpen();
  const inAccess = useInOperatorAccess();
  const mayReload = online && !anythingOpen;
  const nextStep = () => {
    if (cut !== null) return RETURN_TEXT[cut];
    if (reloadSoon) return RELOAD_SOON_TEXT;
    if (!online) return CHECKING_TEXT;
    if (!waiting && mayReload) return RETRY_OR_RELOAD_TEXT;
    const text = waiting ? WAITING_TEXT : RETRY_TEXT;
    return inAccess ? text : `${text} ${openHint(openIn)}`;
  };
  const step = nextStep();
  // Störung, Papier und Neuladen sagen die Bildschirme um diese Meldung herum an.
  const said = useSaid(
    title,
    reloadSoon ? null : step,
    () => document.activeElement === headingRef.current,
  );
  return (
    <>
      <Heading ref={headingRef} tabIndex={-1}>
        {title}
      </Heading>
      <p>{cut === null ? step : `${CUT_TEXT[cut]} ${step}`}</p>
      {meanwhile === undefined || inAccess || reloadSoon ? null : <p>{meanwhile}</p>}
      <p aria-live="polite" aria-atomic="true" className="visually-hidden">
        {said}
      </p>
      {cut !== null ? null : (
        <div className="empty__acts">
          <button type="button" className="btn btn--primary btn--big" onClick={onRetry}>
            Erneut versuchen
          </button>
          {mayReload ? (
            <button type="button" className="btn btn--big" onClick={reloadApp}>
              App neu laden
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}
