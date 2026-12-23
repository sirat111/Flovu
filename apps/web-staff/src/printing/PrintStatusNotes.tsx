import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { PrintingStatusResponse } from '@fluvo/schemas';
import { AlertIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import {
  COPY_NAME,
  printerFaultReason,
  printerNote,
  unknownNote,
  waitingNote,
  type PrintNotePage,
  type PrintNoteText,
} from './print-status-texts';
import { PrintSaidContext, type PrintSaid, type PrintSaidChannel } from './print-said';

// Hinweis oben auf Übersicht und „Heute“: Drucker gestört oder Bons, die zu lange warten. Nur Nummer und Exemplar,
// keine Personendaten (Regel 8). Warten Bons, nennt je Exemplar eine Zeile Ursache und Handgriff und bietet „Ansehen“;
// der Hinweis zum gestörten Drucker steht darüber, solange keine Zeile dieselbe Ursache nennt. Höchstens drei Zeilen
// zu Bons, der Rest als „und N weitere“. Ist der Stand zu
// lange nicht abrufbar, steht statt allem „Druckzustand unbekannt seit …“. Die Zeilen tragen feste Schlüssel, damit
// ein Fokus auf „Ansehen“ beim nächsten Stand stehen bleibt.
//
// Angesagt wird nicht hier, sondern über `PrintStatusAlert` in der Hülle: Ist ein Blatt offen, ist der Inhalt der
// Seite inert, und eine Region darin hörte niemand; dann sagt das Blatt selbst an (`print-said`). Liegt eine weitere
// modale Ebene darüber, wartet die Ansage, bis sie zu ist. Die Region steht von Anfang an (leer) im Baum und sagt nur
// Neues oder Geändertes, nicht bei jeder Abfrage.

export interface PrintStatusNotesProps {
  // `null`: noch kein Stand bekannt.
  readonly status: PrintingStatusResponse | null;
  // Seit wann der Stand nicht abrufbar ist; ohne Angabe frisch.
  readonly unknownSince?: string | null | undefined;
  readonly timezone: string;
  // „Ansehen“: öffnet das Detailblatt dieser Bestellung.
  readonly onOpen: (orderId: string, orderNumber: string, trigger: HTMLElement) => void;
  // Hauptüberschrift der Seite: Ziel des Fokus, wenn ein fokussiertes „Ansehen“ verschwindet und keines bleibt.
  readonly fallbackFocusRef?: RefObject<HTMLElement | null> | undefined;
  // Seite des Hinweises; bestimmt, wo der Handgriff „noch einmal drucken“ hinführt. Ohne Angabe „Heute“.
  readonly page?: PrintNotePage | undefined;
}

const MAX_LINES = 3;

interface OpenTarget {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly label: string;
}

interface Line extends PrintNoteText {
  readonly key: string;
  readonly open: OpenTarget | null;
}

interface Notes {
  readonly lines: readonly Line[];
  readonly more: number;
}

function notesOf(
  status: PrintingStatusResponse | null,
  unknownSince: string | null,
  timezone: string,
  page: PrintNotePage,
  inAccess: boolean,
): Notes {
  if (unknownSince !== null) {
    return {
      lines: [{ ...unknownNote(unknownSince, timezone), key: 'unknown', open: null }],
      more: 0,
    };
  }
  if (status === null) return { lines: [], more: 0 };
  const shown = status.waiting.slice(0, MAX_LINES);
  // Nennt schon eine Zeile dieselbe Ursache, sagt sie mit ihrem Handgriff, was am Drucker zu tun ist.
  const reason = printerFaultReason(status.printer);
  const note =
    reason === null || shown.some((job) => job.cause === reason)
      ? null
      : printerNote(status.printer, timezone, shown);
  const printer: Line[] = note === null ? [] : [{ ...note, key: 'printer', open: null }];
  return {
    lines: [
      ...printer,
      ...shown.map((job) => ({
        ...waitingNote(job, page, inAccess),
        key: `${job.order_id}:${job.copy_label}`,
        open: {
          orderId: job.order_id,
          orderNumber: job.order_number,
          label: `Ansehen: Bestellung ${job.order_number}, ${COPY_NAME[job.copy_label]}`,
        },
      })),
    ],
    more: Math.max(0, status.waiting.length - MAX_LINES) + status.waiting_more,
  };
}

function moreText(more: number): string {
  return `und ${more} weitere`;
}

// Was die Ansage sagen kann: dieselben Zeilen wie sichtbar, samt „und N weitere“, je mit festem Schlüssel.
export function printStatusEntries(
  status: PrintingStatusResponse | null,
  unknownSince: string | null,
  timezone: string,
  page: PrintNotePage,
  inAccess: boolean,
): ReadonlyMap<string, string> {
  const { lines, more } = notesOf(status, unknownSince, timezone, page, inAccess);
  const entries = new Map(lines.map((line) => [line.key, `${line.title} ${line.detail}`]));
  if (more > 0) entries.set('more', `${moreText(more)}.`);
  return entries;
}

// „Ansehen“ in den Hinweisen zum Druck, in ihrer Reihenfolge.
export function printNoteButtonsIn(root: ParentNode | null): HTMLElement[] {
  return root === null ? [] : [...root.querySelectorAll<HTMLElement>('button[data-print-open-id]')];
}

// Verschwindet ein fokussiertes „Ansehen“ mit einem neuen Stand (Bon gedruckt, Stand unbekannt), geht der Fokus auf
// das „Ansehen“, das an seine Stelle rückt, sonst das letzte, sonst auf die Hauptüberschrift — nie ins Leere.
// Verschwindet das fokussierte Element, kommt ein `blur` ohne neues Ziel; das zählt nicht als Verlassen. Steht der
// Knopf nach einem solchen `blur` noch da, hat der Fokus ihn verlassen (Tipp ins Leere): dann springt er später nicht
// ungefragt zurück.
function useNoteFocus(fallbackFocusRef: RefObject<HTMLElement | null> | undefined) {
  const rootRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<{ readonly button: HTMLElement; readonly index: number } | null>(null);
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    if (focused === null || focused.button.isConnected) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const buttons = printNoteButtonsIn(rootRef.current);
    (buttons[focused.index] ?? buttons[buttons.length - 1] ?? fallbackFocusRef?.current)?.focus();
  });
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const index = printNoteButtonsIn(rootRef.current).indexOf(event.target);
    focusedRef.current = index < 0 ? null : { button: event.target, index };
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget !== null) {
      focusedRef.current = null;
      return;
    }
    // Erst nach dem Zeichnen entscheidbar: beim Entfernen hängt der Knopf dann nicht mehr im Baum.
    const left = event.target;
    queueMicrotask(() => {
      if (left.isConnected && focusedRef.current?.button === left) focusedRef.current = null;
    });
  };
  return { rootRef, onFocus, onBlur };
}

export function PrintStatusNotes({
  status,
  unknownSince = null,
  timezone,
  onOpen,
  fallbackFocusRef,
  page = 'today',
}: PrintStatusNotesProps) {
  const inAccess = useInOperatorAccess();
  const { lines, more } = notesOf(status, unknownSince, timezone, page, inAccess);
  const { rootRef, onFocus, onBlur } = useNoteFocus(fallbackFocusRef);
  if (lines.length === 0) return null;
  return (
    <div className="notes" ref={rootRef} onFocus={onFocus} onBlur={onBlur}>
      {lines.map((line) => (
        <div key={line.key} className="note note--error">
          <AlertIcon />
          <div>
            <b>{line.title}</b>
            <span>{line.detail}</span>
          </div>
          {line.open === null ? null : <OpenButton target={line.open} onOpen={onOpen} />}
        </div>
      ))}
      {more > 0 ? <p>{moreText(more)}</p> : null}
    </div>
  );
}

export interface PrintStatusAlertProps {
  readonly status: PrintingStatusResponse | null;
  readonly unknownSince: string | null;
  readonly timezone: string;
  // Solange die Hülle keinen Hinweis zum Druck zeigt (Seite „Neue Bestellung“), wird nichts angesagt; ein Wechsel
  // wird angesagt, sobald der Hinweis wieder zu sehen ist.
  readonly paused?: boolean | undefined;
  // Die Seiten der Hülle: ihre Blätter sagen über `SheetPrintSaidRegion` an, solange sie offen sind.
  readonly children?: ReactNode;
  // Gezeigte Seite: angesagt wird ihr Wortlaut. Ohne Angabe „Heute“.
  readonly page?: PrintNotePage | undefined;
}

interface Announced {
  // Was zuletzt angesagt oder schon zu sehen war, je Schlüssel.
  readonly entries: ReadonlyMap<string, string>;
  readonly said: PrintSaid | null;
  // Zahl der bisherigen Ansagen; macht jede neue zu einem neuen Knoten.
  readonly count: number;
}

function sameEntries(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, text] of a) if (b.get(key) !== text) return false;
  return true;
}

// Angesagt wird nur, was neu hinzukam oder sich änderte; was gleich blieb, wird nicht wiederholt, ein Wegfall nicht
// angesagt. Verglichen wird im Wortlaut von „Heute“, damit ein Seitenwechsel nichts neu ansagt. Jede Ansage ist
// drängend: es geht immer um eine Störung oder einen unbekannten Stand.
export function PrintStatusAlert({
  status,
  unknownSince,
  timezone,
  paused = false,
  children,
  page = 'today',
}: PrintStatusAlertProps) {
  const inAccess = useInOperatorAccess();
  const entries = printStatusEntries(status, unknownSince, timezone, 'today', inAccess);
  const spoken = printStatusEntries(status, unknownSince, timezone, page, inAccess);
  const [sheets, setSheets] = useState(0);
  // Offene modale Ebenen über Seite oder Blatt: solange eine offen ist, wird wie bei `paused` nichts angesagt und
  // nichts als gesagt gemerkt.
  const [holds, setHolds] = useState(0);
  const [announced, setAnnounced] = useState<Announced>({
    entries: new Map(),
    said: null,
    count: 0,
  });
  if (!paused && holds === 0 && !sameEntries(announced.entries, entries)) {
    const changed = [...entries].filter(([key, text]) => announced.entries.get(key) !== text);
    setAnnounced({
      entries,
      count: announced.count + 1,
      said:
        changed.length === 0
          ? null
          : {
              id: announced.count + 1,
              text: changed.map(([key, text]) => spoken.get(key) ?? text).join(' '),
              inSheet: sheets > 0,
            },
    });
  }
  const claim = useCallback(() => {
    setSheets((n) => n + 1);
    return () => setSheets((n) => n - 1);
  }, [setSheets]);
  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, [setHolds]);
  const { said } = announced;
  const channel = useMemo<PrintSaidChannel>(() => ({ said, claim, hold }), [said, claim, hold]);
  return (
    <>
      <div role="alert" className="visually-hidden">
        {said === null || said.inSheet ? null : <span key={said.id}>{said.text}</span>}
      </div>
      <PrintSaidContext.Provider value={channel}>{children}</PrintSaidContext.Provider>
    </>
  );
}

function OpenButton({
  target,
  onOpen,
}: {
  readonly target: OpenTarget;
  readonly onOpen: PrintStatusNotesProps['onOpen'];
}) {
  return (
    <div className="note__acts">
      <button
        type="button"
        className="btn"
        aria-label={target.label}
        aria-haspopup="dialog"
        data-print-open-id={target.orderId}
        onClick={(event) => onOpen(target.orderId, target.orderNumber, event.currentTarget)}
      >
        Ansehen
      </button>
    </div>
  );
}
