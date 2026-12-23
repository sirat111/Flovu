import { useCallback, useId, useState, type Ref } from 'react';
import { OfflineIcon } from '../icons';
import { useReloadAnnouncement } from '../pwa/AppVersionNote';
import { isOffline, type ConnectionStatus } from './connectivity';
import { BACK_SAID, outageNoticeOf, type OutageNotice } from './outage-notice';
import { MOUNT_OUTAGE_SAY_DELAY_MS, useOutageAnnouncement } from './use-outage-announcement';

// Hinweis zur Verbindung auf den Bildschirmen vor der Hülle (Prototyp annahme-anmelden, Zustand offline):
// offline oder gestört mit dem Weg auf Papier, „wird geprüft“ als Zwischenstand. Benannter Bereich und
// Fokusziel, keine Live-Region: angesagt wird der Wechsel in `OutageAnnouncer`, sonst hörte der Vorleser
// ihn doppelt. Der Weg auf Papier ist die Beschreibung, damit ihn der Vorleser beim Fokus mitliest. Das
// Element bleibt beim Wechsel von „wird geprüft“ zu offline/gestört dasselbe, damit ein Fokus darauf nicht
// verloren geht. Online: nichts.

// Markiert jedes Element, das den Störungshinweis trägt: liegt der Fokus darin, liest der Vorleser ihn
// ohnehin, und die Kurzansage entfällt.
export const OUTAGE_NOTE_ATTRIBUTE = 'data-outage-note';

export function OutageNote({
  connection,
  noteRef,
  noticeOf = outageNoticeOf,
}: {
  readonly connection: ConnectionStatus;
  readonly noteRef?: Ref<HTMLDivElement>;
  // Welcher Hinweis zu welchem Zustand gehört; ohne Angabe der vor der Anmeldung.
  readonly noticeOf?: (connection: ConnectionStatus) => OutageNotice | null;
}) {
  const titleId = useId();
  const detailId = useId();
  const notice = noticeOf(connection);
  if (notice === null) return null;
  return (
    <div
      className={isOffline(connection) ? 'note note--error' : 'note note--info'}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={notice.detail === null ? undefined : detailId}
      ref={noteRef}
      tabIndex={-1}
      {...{ [OUTAGE_NOTE_ATTRIBUTE]: '' }}
    >
      <OfflineIcon />
      <div>
        <b id={titleId}>{notice.title}</b>
        {notice.detail === null ? null : <span id={detailId}>{notice.detail}</span>}
      </div>
    </div>
  );
}

function focusOnOutageNote(): boolean {
  return document.activeElement?.closest(`[${OUTAGE_NOTE_ATTRIBUTE}]`) != null;
}

// Immer eingehängte Ansage-Region der Bildschirme vor der Hülle: jeder Wechsel der Verbindung einmal,
// mit den Sätzen der Hülle. Die Hülle hat ihre eigene; beim Übergang in die Hülle hängt diese aus.
export function OutageAnnouncer({
  connection,
  withPaper = true,
  mountDelayMs = MOUNT_OUTAGE_SAY_DELAY_MS,
}: {
  readonly connection: ConnectionStatus;
  // Ob die Ansage den Weg auf Papier nennt; im Betreiber-Zugriff nicht.
  readonly withPaper?: boolean;
  readonly mountDelayMs?: number;
}) {
  const [spoken, setSpoken] = useState<{ readonly text: string; readonly key: number } | null>(
    null,
  );
  const speak = useCallback(
    (text: string) => setSpoken((last) => ({ text, key: (last?.key ?? 0) + 1 })),
    [],
  );
  useOutageAnnouncement({
    connection,
    speak,
    backSaid: () => BACK_SAID,
    withPaper,
    mountDelayMs,
    alreadyHeard: focusOnOutageNote,
  });
  useReloadAnnouncement(speak);
  // `aria-live` statt `role="status"`: für Vorleser gleich höflich, aber kein zweiter Status neben dem
  // sichtbaren Ladehinweis der Bildschirme.
  return (
    <p aria-live="polite" aria-atomic="true" className="visually-hidden">
      {spoken === null ? null : <span key={spoken.key}>{spoken.text}</span>}
    </p>
  );
}
