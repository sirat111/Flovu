import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { SaidRegion, type Said } from '../SaidRegion';
import { Note, QUIET_TEXT, QuietButton } from './LiveNotes';
import { waitingText } from './live-signals';
import type { ShellLive } from './use-shell-live';

// Klingelt es, während eine modale Ebene offen ist (Blatt, Rückfrage, „Bestellung ändern“), liegen Hinweis und Knopf
// der Hülle dahinter und sind inert. Der Ton muss sich trotzdem anhalten lassen (WCAG 1.4.2): Jede Ebene trägt deshalb
// `SheetLiveNote`. Gezeigt und angesagt wird nur in der obersten; was sie sagt, holt die Hülle danach nicht nach.

interface LiveSheetChannel extends Pick<
  ShellLive,
  'ringingCount' | 'sound' | 'quiet' | 'setQuiet'
> {
  // Die oberste Ebene: die zuletzt geöffnete.
  readonly top: string | null;
  readonly ordersSaid: HeardSaid;
  readonly quietSaid: HeardSaid;
  // Eine Ebene ist offen; der Rückgabewert meldet sie wieder ab.
  readonly claim: (layer: string) => () => void;
}

export const LiveSheetContext = createContext<LiveSheetChannel | null>(null);

// Klingelt es gerade hörbar, also ohne „1 Minute stumm“? Ob der Browser den Ton sperrt, zählt nicht: Dann bleibt
// das Leuchten des Quittier-Knopfs das einzige Zeichen. Ohne Live-Meldung nie.
export function useRingingNow(): boolean {
  const channel = useContext(LiveSheetContext);
  return channel !== null && channel.ringingCount > 0 && !channel.quiet;
}

const SHELL = 'shell';

interface HeardSaid {
  readonly said: Said | null;
  // Wer sie angesagt hat: eine Ebene oder die Hülle.
  readonly by: string;
}

// Jede Ansage gehört dem, der beim Eintreffen oben liegt. Liegt etwas ohne eigenen Hinweis darüber (`null`), wartet sie.
function useHeardBy(said: Said | null, speaker: string | null): HeardSaid {
  const [heard, setHeard] = useState<HeardSaid>({ said: null, by: SHELL });
  if (speaker !== null && said !== heard.said) setHeard({ said, by: speaker });
  return heard;
}

function ofShell({ said, by }: HeardSaid): Said | null {
  return by === SHELL ? said : null;
}

// Verteilt den Live-Stand: `channel` an die Ebenen, `shellLive` an die Hülle, ohne das, was eine Ebene gesagt hat.
export function useSheetLive(
  live: ShellLive,
  covered: boolean,
): { readonly channel: LiveSheetChannel; readonly shellLive: ShellLive } {
  const [layers, setLayers] = useState<readonly string[]>([]);
  const claim = useCallback((layer: string) => {
    setLayers((open) => [...open, layer]);
    return () => setLayers((open) => open.filter((other) => other !== layer));
  }, []);
  const top = layers[layers.length - 1] ?? null;
  const speaker = top ?? (covered ? null : SHELL);
  const ordersSaid = useHeardBy(live.ordersSaid, speaker);
  const quietSaid = useHeardBy(live.quietSaid, speaker);
  const { ringingCount, sound, quiet, setQuiet } = live;
  const channel = useMemo(
    () => ({ ringingCount, sound, quiet, setQuiet, top, ordersSaid, quietSaid, claim }),
    [ringingCount, sound, quiet, setQuiet, top, ordersSaid, quietSaid, claim],
  );
  return {
    channel,
    shellLive: { ...live, ordersSaid: ofShell(ordersSaid), quietSaid: ofShell(quietSaid) },
  };
}

// Ohne „Zur Übersicht“: Niemand soll von hier aus versehentlich eine Eingabe verlassen. Ohne Live-Meldung fehlt alles.
export function SheetLiveNote({
  headingRef,
}: {
  // Dorthin geht der Fokus, wenn der Hinweis mit ihm verschwindet.
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const channel = useContext(LiveSheetContext);
  const layer = useId();
  const claim = channel?.claim;
  useLayoutEffect(() => claim?.(layer), [claim, layer]);
  if (channel === null) return null;
  const { top, ringingCount, sound, quiet, setQuiet, ordersSaid, quietSaid } = channel;
  const hushable = sound === 'ready';
  return (
    <>
      {top === layer && ringingCount > 0 ? (
        <SheetNote>
          <Note
            title={waitingText(ringingCount)}
            detail={hushable && quiet ? QUIET_TEXT : undefined}
          >
            {hushable ? (
              <QuietButton live={{ quiet, setQuiet }} headingRef={headingRef} />
            ) : undefined}
          </Note>
        </SheetNote>
      ) : null}
      {/* Stehen von Anfang an leer da, damit ein Vorleser die erste Ansage hört. */}
      <SaidRegion said={ordersSaid.by === layer ? ordersSaid.said : null} silent={false} />
      <SaidRegion said={quietSaid.by === layer ? quietSaid.said : null} silent={false} />
    </>
  );
}

// Schwebt neben dem Blatt (.sheet-live). Nur wo daneben kein Platz ist, klebt der Hinweis oben im Blatt und nähme Höhe:
// Dort rollt der Inhalt um sie weiter, damit unter dem Finger alles stehen bleibt. Ist schon gerollt, macht das der
// Browser.
function SheetNote({ children }: { readonly children: ReactNode }) {
  const noteRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const note = noteRef.current;
    const sheet = note?.offsetParent ?? null;
    if (note === null || sheet === null || sheet.scrollTop > 0) return;
    if (getComputedStyle(note).position !== 'sticky') return;
    sheet.scrollTop = note.offsetHeight + parseFloat(getComputedStyle(sheet).rowGap);
  }, []);
  // Klebt er, darf er beim Durchgehen mit Tab kein Fokusziel verdecken (WCAG 2.4.11): Das Blatt hält seine Höhe beim
  // Rollen frei (`scroll-padding-top`). Sie hängt an Breite und Text.
  useLayoutEffect(() => {
    const note = noteRef.current;
    const sheet = note?.closest<HTMLElement>('.sheet') ?? null;
    if (note === null || sheet === null) return undefined;
    const update = () => sheet.style.setProperty('--sheet-live-height', `${note.offsetHeight}px`);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(note);
    return () => {
      observer?.disconnect();
      sheet.style.removeProperty('--sheet-live-height');
    };
  }, []);
  return (
    <div ref={noteRef} className="sheet-live">
      {children}
    </div>
  );
}
