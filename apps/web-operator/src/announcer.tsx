import { useCallback, useRef, useState } from 'react';

// Dauerhafte Live-Regionen der ganzen App: Neu eingefügte Regionen liest ein Vorleser oft nicht vor, deshalb stehen
// beide von Anfang an da und bekommen je Ansage einen neuen Absatz. So wird auch derselbe Satz zweimal vorgelesen.
// Sichtbare Meldungen tragen selbst keine Live-Rolle, sonst käme der Text doppelt.

interface Announcement {
  readonly id: number;
  readonly text: string;
}

export interface Announcer {
  readonly polite: Announcement | null;
  readonly urgent: Announcement | null;
  readonly say: (text: string) => void;
  readonly shout: (text: string) => void;
  // Räumt die letzte dringende Ansage weg, wenn sie zu nichts mehr gehört, was dasteht.
  readonly hush: () => void;
}

export function useAnnouncer(): Announcer {
  const next = useRef(0);
  const [polite, setPolite] = useState<Announcement | null>(null);
  const [urgent, setUrgent] = useState<Announcement | null>(null);
  const say = useCallback((text: string) => {
    next.current += 1;
    setPolite({ id: next.current, text });
  }, []);
  const shout = useCallback((text: string) => {
    next.current += 1;
    setUrgent({ id: next.current, text });
  }, []);
  const hush = useCallback(() => setUrgent(null), []);
  return { polite, urgent, say, shout, hush };
}

export function LiveRegions({ announcer }: { announcer: Announcer }) {
  const { polite, urgent } = announcer;
  return (
    <>
      <div aria-live="polite" className="visually-hidden">
        {polite === null ? null : <p key={polite.id}>{polite.text}</p>}
      </div>
      <div role="alert" className="visually-hidden">
        {urgent === null ? null : <p key={urgent.id}>{urgent.text}</p>}
      </div>
    </>
  );
}
