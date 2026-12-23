import type { ConnectionStatus } from '../connectivity/connectivity';
import { ClockIcon, NoteIcon, OfflineIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import { CLOSED_TITLE, closedDetailText, type OpeningKnown } from './opening-text';

// Hinweis offline oder gestört (Prototyp annahme-bestellung): dauerhaft; den Wechsel sagt die Hülle an.
const OFFLINE_TITLE = 'Keine Verbindung.';
const DEGRADED_TITLE = 'Server gestört.';
const OFFLINE_DETAIL =
  'Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen.';
// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier.
const OFFLINE_DETAIL_NO_PAPER =
  'Anlegen geht gerade nicht. Die Eingabe bleibt stehen, solange dieser Tab offen ist.';

// Hinweise oben auf der Seite „Neue Bestellung“: geschlossen (mit der nächsten Öffnung), offline oder
// gestört, und nach der Rückkehr der Hinweis für eine Eingabe, die während der Störung offen war (er
// hängt über `outageId` am Knopf). Ohne Hinweis steht nichts da.
export function DraftNotes({
  nextOpening,
  timezone,
  now,
  offline,
  connection,
  outageText,
  outageId,
  inert,
}: {
  readonly nextOpening: OpeningKnown | null;
  readonly timezone: string;
  readonly now: () => number;
  readonly offline: boolean;
  readonly connection: ConnectionStatus;
  readonly outageText: string | null;
  readonly outageId: string;
  // Ein Blatt ist offen.
  readonly inert: boolean;
}) {
  const withPaper = !useInOperatorAccess();
  if (!offline && outageText === null && nextOpening === null) return null;
  return (
    <div className="notes" inert={inert}>
      {nextOpening === null ? null : (
        <div className="note note--error">
          <ClockIcon />
          <div>
            <b>{CLOSED_TITLE}</b>
            <span>{closedDetailText(nextOpening.reopensAt, timezone, now())}</span>
          </div>
        </div>
      )}
      {offline ? (
        <div className="note note--error">
          <OfflineIcon />
          <div>
            <b>{connection === 'degraded' ? DEGRADED_TITLE : OFFLINE_TITLE}</b>
            <span>{withPaper ? OFFLINE_DETAIL : OFFLINE_DETAIL_NO_PAPER}</span>
          </div>
        </div>
      ) : null}
      {outageText === null ? null : (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <span id={outageId}>{outageText}</span>
          </div>
        </div>
      )}
    </div>
  );
}
