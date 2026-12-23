import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isOffline, type ConnectionStatus } from './connectivity';
import { outageSaid } from './outage-notice';

// Ansage eines Verbindungswechsels für Vorleser, einmal je Wechsel: nach offline oder gestört die
// Kurzansage zum Papier (offline → gestört ist ein neuer Satz), zurück online der Satz des Aufrufers.
// „Wird geprüft“ sagt nichts, ein Neuzeichnen ohne Wechsel auch nicht. Besteht die Störung schon beim
// Einhängen, wird sie einmal leicht verzögert angesagt — eine Meldung, die schon beim Laden dasteht, liest
// ein Vorleser sonst nicht vor —, es sei denn, ein Wechsel kommt zuvor.
//
// `alreadyHeard` meldet, ob der Fokus auf dem Störungshinweis liegt (der Vorleser liest ihn dann samt
// Beschreibung). Mit ihm entfällt die verzögerte Ansage beim Einhängen, wenn der Fokus zum fälligen
// Zeitpunkt dort liegt; und die Ansage eines Wechsels entfällt, wenn der Bildschirm mit diesem Wechsel den
// Fokus auf den Hinweis setzt — sonst hörte der Vorleser beides. Dafür wird die Ansage eines Wechsels erst
// nach den Effekten des Zeichnens entschieden. Ohne `alreadyHeard` wird sofort beim Zeichnen angesagt.

// Verzögerung der Kurzansage, wenn ein Bildschirm schon im Ausfall erscheint.
export const MOUNT_OUTAGE_SAY_DELAY_MS = 600;

export interface OutageAnnouncementOptions {
  readonly connection: ConnectionStatus;
  readonly speak: (text: string) => void;
  // Satz zur Rückkehr; erst beim Wechsel gefragt, damit er den Stand dieses Zeichnens nennt.
  readonly backSaid: () => string;
  // Ob die Ansage den Weg auf Papier nennt; im Betreiber-Zugriff nicht.
  readonly withPaper?: boolean;
  readonly mountDelayMs?: number;
  readonly alreadyHeard?: () => boolean;
}

interface PendingSay {
  readonly text: string;
  readonly seq: number;
  readonly focusBefore: Element | null;
}

export function useOutageAnnouncement({
  connection,
  speak,
  backSaid,
  withPaper = true,
  mountDelayMs = MOUNT_OUTAGE_SAY_DELAY_MS,
  alreadyHeard,
}: OutageAnnouncementOptions): void {
  const [seenConnection, setSeenConnection] = useState(connection);
  const [pending, setPending] = useState<PendingSay | null>(null);
  if (seenConnection !== connection) {
    setSeenConnection(connection);
    let text: string | null = null;
    if (connection === 'offline' || connection === 'degraded')
      text = outageSaid(connection, withPaper);
    else if (connection === 'online' && isOffline(seenConnection)) text = backSaid();
    if (text !== null) {
      if (alreadyHeard === undefined) speak(text);
      else {
        setPending({
          text,
          seq: (pending?.seq ?? 0) + 1,
          focusBefore: document.activeElement,
        });
      }
    }
  }
  const mountConnectionRef = useRef(connection);
  const mountDelayRef = useRef(mountDelayMs);
  const withPaperRef = useRef(withPaper);
  const speakRef = useRef(speak);
  const alreadyHeardRef = useRef(alreadyHeard);
  useLayoutEffect(() => {
    speakRef.current = speak;
    alreadyHeardRef.current = alreadyHeard;
  });
  // Erst nach allen Effekten dieses Zeichnens (auch denen der Eltern, die den Fokus setzen) entscheiden.
  useEffect(() => {
    if (pending === null) return;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      const moved = document.activeElement !== pending.focusBefore;
      if (moved && alreadyHeardRef.current?.() === true) return;
      speakRef.current(pending.text);
    });
    return () => {
      live = false;
    };
  }, [pending]);
  const mountTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const atMount = mountConnectionRef.current;
    if (atMount !== 'offline' && atMount !== 'degraded') return;
    const timer = setTimeout(() => {
      if (alreadyHeardRef.current?.() === true) return;
      speakRef.current(outageSaid(atMount, withPaperRef.current));
    }, mountDelayRef.current);
    mountTimerRef.current = timer;
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (connection !== mountConnectionRef.current) clearTimeout(mountTimerRef.current);
  }, [connection]);
}
