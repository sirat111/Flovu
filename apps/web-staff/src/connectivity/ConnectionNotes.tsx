import { useId, useLayoutEffect, useRef } from 'react';
import { NoteIcon, OfflineIcon, TickIcon } from '../icons';
import { BlockedLine, useInOperatorAccess, useWriteLock } from '../operator/write-lock';
import type { ConnectionStatus } from './connectivity';
import {
  COMMANDS_BLOCKED_ID,
  COMMANDS_BLOCKED_REST,
  COMMANDS_BLOCKED_SHORT,
  PAPER_STEP,
  SHOWN_STATE,
  outageTitle,
} from './outage-notice';

// Hinweise der Übersicht zur Verbindung (Prototyp annahme-uebersicht, `alerts` offline und reconnected;
// FA-14, ADR 0013). Offline oder gestört: die Pflicht-Meldung mit der Anleitung für Papier, über allem
// anderen. Nach der Rückkehr: „Verbindung wieder da.“, bis jemand „Übergaben nachgetragen“ tippt; verschwindet
// der Knopf mit dem Fokus (erneuter Ausfall), bekommt die Hülle Bescheid, um den Fokus auf einen
// bleibenden Nachbarn zu setzen. Angesagt wird der Wechsel von der Hülle in ihrer immer eingehängten
// Region, nicht hier (kein Doppeln); die Meldung ist ein benannter Bereich wie der Papier-Hinweis auf
// „Heute“, Titel als Name, Text und Schritte als Beschreibung. „+ Neue Bestellung“ und der Kopf bleiben nutzbar; die Seite „Neue
// Bestellung“ sperrt selbst das Anlegen.
//
// Im Betreiber-Zugriff (ADR 0075) wird nichts aufgenommen und nichts nachgetragen: Ohne Netz bleibt nur der Titel mit
// dem angezeigten Stand, ohne die Schritte auf Papier, denn die sind Anweisungen an das Personal (den Grund der
// gesperrten Knöpfe nennt dann die Hülle). Nach der Rückkehr steht kein Hinweis da; die Ansage „Verbindung wieder da.“
// der Hülle genügt.
//
// Aus dem Prototyp übernommen sind nur die Sätze, die heute stimmen: die Zeit des Ausfalls wird nicht
// erfasst (die Liste zeigt den letzten geladenen Stand), die KI nimmt noch keine Anrufe an, Bons druckt
// fluvo noch nicht (abgehakt wird auf Papier statt auf dem Bon), und beim Nachtragen fragt fluvo noch nicht
// nach der Uhrzeit.

const OFFLINE_TEXT = `${SHOWN_STATE} Jetzt auf Papier weiterarbeiten:`;

const RECONNECTED_TITLE = 'Verbindung wieder da.';
const RECONNECTED_TEXT =
  'Was während des Ausfalls abgeholt oder geliefert wurde, jetzt nachtragen. Papier-Bestellungen bleiben auf Papier.';

export const SNAPSHOT_NOT_SAVED = 'Stand für den Ausfall nicht gesichert.';
const SNAPSHOT_NOT_SAVED_TEXT =
  'Bei einem Neustart ohne Internet können laufende Bestellungen fehlen. Sonst läuft alles normal.';

// Der Stand für den Ausfall ließ sich nicht schreiben (Speicher, unbrauchbare Antwort): ruhiger Hinweis, die
// Arbeit geht weiter. Angesagt wird er von der Hülle, wie jeder Wechsel.
export function SnapshotNotSavedNote({ inert }: { readonly inert: boolean }) {
  const titleId = useId();
  const textId = useId();
  return (
    <div className="notes" inert={inert}>
      <div
        className="note note--warning"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <NoteIcon />
        <div>
          <b id={titleId}>{SNAPSHOT_NOT_SAVED}</b>
          <span id={textId}>{SNAPSHOT_NOT_SAVED_TEXT}</span>
        </div>
      </div>
    </div>
  );
}

export const SNAPSHOT_NOT_DELETED = 'Alter Stand ließ sich nicht löschen.';
const SNAPSHOT_NOT_DELETED_TEXT =
  'Er wird nicht mehr angezeigt und beim nächsten Öffnen erneut gelöscht. Hält das an, bitte melden.';

// Der Stand für den Ausfall ließ sich beim Abmelden, Neu-Einrichten oder Sitzungsende nicht löschen. Gezeigt
// wird er nie mehr (Merker), aber er liegt noch auf dem Gerät: das wird nicht verschwiegen.
export function SnapshotNotDeletedNote() {
  const titleId = useId();
  const textId = useId();
  return (
    <div className="notes">
      <div
        className="note note--warning"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <NoteIcon />
        <div>
          <b id={titleId}>{SNAPSHOT_NOT_DELETED}</b>
          <span id={textId}>{SNAPSHOT_NOT_DELETED_TEXT}</span>
        </div>
      </div>
    </div>
  );
}

export function ConnectionNotes({
  connection,
  reconnected,
  inert,
  onRecovered,
  onFocusLost,
}: {
  readonly connection: ConnectionStatus;
  // Die App war offline oder gestört und ist wieder online; noch nicht „Übergaben nachgetragen“.
  readonly reconnected: boolean;
  // Ein Blatt der Übersicht ist offen.
  readonly inert: boolean;
  readonly onRecovered: () => void;
  // Der Knopf „Übergaben nachgetragen“ verschwand, während er den Fokus hatte.
  readonly onFocusLost: () => void;
}) {
  const inAccess = useInOperatorAccess();
  // Ohne die Befugnis für Bestellungen steht hier einmal, warum die Knöpfe der Liste gesperrt sind.
  const ordersLock = useWriteLock('orders');
  const titleId = useId();
  const textId = useId();
  const stepsId = useId();
  const showsButton =
    reconnected && !inAccess && connection !== 'offline' && connection !== 'degraded';
  const buttonHadFocusRef = useRef(false);
  const onFocusLostRef = useRef(onFocusLost);
  useLayoutEffect(() => {
    onFocusLostRef.current = onFocusLost;
  });
  useLayoutEffect(() => {
    if (showsButton || !buttonHadFocusRef.current) return;
    buttonHadFocusRef.current = false;
    onFocusLostRef.current();
  }, [showsButton]);
  if (connection === 'offline' || connection === 'degraded') {
    // Im Zugriff nur Titel und Stand: Die Schritte auf Papier sind Anweisungen an das Personal.
    const withSteps = !inAccess;
    return (
      <div className="notes" inert={inert}>
        <div
          className="note note--error"
          role="group"
          aria-labelledby={titleId}
          aria-describedby={`${textId} ${withSteps ? stepsId : COMMANDS_BLOCKED_ID}`}
        >
          <OfflineIcon />
          <div>
            <b id={titleId}>{outageTitle(connection)}</b>
            <span id={textId}>{withSteps ? OFFLINE_TEXT : SHOWN_STATE}</span>
            {withSteps ? (
              <ol id={stepsId} className="offline__steps">
                <li>{PAPER_STEP}</li>
                <li>
                  {/* Grund der gesperrten Knöpfe in Zeilen und Jetzt-Leiste: sie zeigen hierher. */}
                  <span id={COMMANDS_BLOCKED_ID}>{COMMANDS_BLOCKED_SHORT}</span>
                  {COMMANDS_BLOCKED_REST}
                </li>
              </ol>
            ) : ordersLock === null ? (
              <span id={COMMANDS_BLOCKED_ID}>{`${COMMANDS_BLOCKED_SHORT}.`}</span>
            ) : (
              <span id={COMMANDS_BLOCKED_ID}>{ordersLock}</span>
            )}
          </div>
        </div>
      </div>
    );
  }
  if (ordersLock !== null) {
    return (
      <div className="notes" inert={inert}>
        <BlockedLine why={ordersLock} id={COMMANDS_BLOCKED_ID} />
      </div>
    );
  }
  if (!reconnected || inAccess) return null;
  return (
    <div className="notes" inert={inert}>
      <div className="note note--info">
        <TickIcon />
        <div>
          <b>{RECONNECTED_TITLE}</b>
          <span>{RECONNECTED_TEXT}</span>
        </div>
        <div className="note__acts">
          <button
            type="button"
            className="btn"
            onClick={() => {
              // Der Knopf verschwindet gewollt; den Fokus setzt die Hülle selbst.
              buttonHadFocusRef.current = false;
              onRecovered();
            }}
            onFocus={() => {
              buttonHadFocusRef.current = true;
            }}
            onBlur={() => {
              buttonHadFocusRef.current = false;
            }}
          >
            Übergaben nachgetragen
          </button>
        </div>
      </div>
    </div>
  );
}
