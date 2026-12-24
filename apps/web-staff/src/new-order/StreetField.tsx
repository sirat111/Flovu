import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  MIN_STREET_PREFIX_LENGTH,
  OPENSTREETMAP_ATTRIBUTION,
  type DeliveryPlace,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import { unavailableText, useOutageCause } from '../connectivity/outage-cause';
import { ExternalIcon } from '../icons';
import { describedBy } from './described-by';
import { nearestScrollTop } from './reveal-line';
import { ADDRESS_FIELD_LIMIT, type StreetPlaceOutcome } from './order-draft';
import { useBoxTap } from './use-box-tap';
import {
  STREET_SEARCH_DELAY_MS,
  useStreetSearch,
  type StreetSearchState,
} from './use-street-search';

export const STREET_SUGGESTIONS_LABEL = 'Straßenvorschläge';

const OPENS_IN_BROWSER = 'öffnet im Browser';

// Im Ausfall steht statt des Stands der Suche der Satz zur Ursache.
function useNoteInOutage(offline: boolean, note: string | null): string | null {
  const cause = useOutageCause();
  return offline ? `${unavailableText('Straßenvorschläge', cause)} — frei weitertippen.` : note;
}

// Gleiche Referenz für „keine Vorschläge“, damit der gemerkte Stand nicht bei jedem Rendern wechselt.
const NO_SUGGESTIONS: readonly StreetSuggestion[] = [];

// Sichtbarer Satz unter der Straße, wenn es keine Vorschläge gibt; freies Tippen bleibt immer möglich.
function streetSearchNote(state: StreetSearchState): string | null {
  switch (state.kind) {
    case 'empty':
      return 'Keine Straße gefunden — frei weitertippen.';
    case 'rate_limited':
      return 'Vorschläge kurz gebremst — frei weitertippen.';
    case 'error':
      return 'Vorschläge nicht geladen — frei weitertippen.';
    case 'idle':
    case 'loading':
    case 'results':
      return null;
    default: {
      const unknown: never = state;
      return unknown;
    }
  }
}

type QuietOutcome = Extract<StreetSearchState['kind'], 'empty' | 'rate_limited' | 'error'>;

// Ausgang ohne Vorschläge für die unsichtbare Region; `null`, wenn es keinen solchen gibt, `undefined`
// während des Ladens (dann gilt der zuletzt angesagte weiter).
function quietOutcome(state: StreetSearchState): QuietOutcome | null | undefined {
  switch (state.kind) {
    case 'empty':
    case 'rate_limited':
    case 'error':
      return state.kind;
    case 'loading':
      return undefined;
    case 'idle':
    case 'results':
      return null;
    default: {
      const unknown: never = state;
      return unknown;
    }
  }
}

// Kurz und ohne Anfang: die Ansage ergänzt nur den sichtbaren Satz am Feld.
const QUIET_ANNOUNCEMENT: Readonly<Record<QuietOutcome, string>> = {
  empty: 'Keine Vorschläge.',
  rate_limited: 'Vorschläge gebremst.',
  error: 'Vorschläge nicht geladen.',
};

// Ansage nach der Übernahme: nur die Zone (aus der Auswahl), nie der Straßenname.
function pickAnnouncement(outcome: StreetPlaceOutcome, place: DeliveryPlace | undefined): string {
  switch (outcome) {
    case 'set':
      return place === undefined ? 'Zone gesetzt.' : `Zone gesetzt: ${place.name}.`;
    case 'changed':
      return place === undefined ? 'Zone geändert.' : `Zone geändert: ${place.name}.`;
    case 'kept':
      return 'Straße übernommen, Zone unverändert.';
    case 'missing':
      return 'Straße übernommen, bitte Zone wählen.';
    case 'unlisted':
      return 'Straße übernommen, Zone prüfen.';
    case 'places_unavailable':
      return 'Straße übernommen.';
    default: {
      const unknown: never = outcome;
      return unknown;
    }
  }
}

function countAnnouncement(count: number): string {
  return count === 1 ? '1 Vorschlag' : `${count} Vorschläge`;
}

export function placeOf(
  suggestion: StreetSuggestion,
  places: readonly DeliveryPlace[],
): DeliveryPlace | undefined {
  const id = suggestion.zone_id;
  return id === null ? undefined : places.find((place) => place.zone_id === id);
}

interface ShownSuggestion {
  readonly key: string;
  readonly suggestion: StreetSuggestion;
  readonly place: DeliveryPlace | undefined;
}

// Vorschläge, die gleich angezeigt würden (gleiche Straße, gleicher Ort aus der Ortsliste bzw. beide
// ohne Ort), stehen nur einmal da; PLZ und Ortsteil des Vorschlags sieht niemand und unterscheiden
// deshalb nicht. Der Schlüssel ist genau das Angezeigte und damit eindeutig. Stehen hinter einer Zeile
// ohne Ort verschiedene Ort-Auflösungen (keiner, verschiedene nicht gelistete), ist ihr Ort mehrdeutig
// — unabhängig von der Reihenfolge der Antwort.
function distinctShown(
  suggestions: readonly StreetSuggestion[],
  places: readonly DeliveryPlace[],
): readonly ShownSuggestion[] {
  const indexByKey = new Map<string, number>();
  const shown: ShownSuggestion[] = [];
  for (const suggestion of suggestions) {
    const place = placeOf(suggestion, places);
    const key = JSON.stringify([suggestion.street, place?.zone_id ?? null]);
    const index = indexByKey.get(key);
    if (index === undefined) {
      indexByKey.set(key, shown.length);
      shown.push({ key, suggestion, place });
      continue;
    }
    const first = shown[index];
    if (first !== undefined && first.suggestion.zone_id !== suggestion.zone_id) {
      shown[index] = { key, suggestion: { ...first.suggestion, zone_id: null }, place };
    }
  }
  return shown;
}

interface Said {
  readonly text: string;
  // Neuer Knoten je Ansage: auch derselbe Satz zweimal hintereinander wird erneut gesprochen.
  readonly id: number;
}

// Straßenfeld als Combobox (WAI-ARIA 1.2, Liste mit `aria-activedescendant`): ab zwei Zeichen und nach
// der Tipp-Pause stehen Vorschläge in einem Kasten unter dem Feld, je Vorschlag die Straße und darunter
// der Ort aus der Ortsliste — nie Ort oder Ortsteil des Vorschlags. Nur die Liste scrollt; der Hinweis
// auf OpenStreetMap ist feste Fußzeile des Kastens. Pfeiltasten und Enter wählen, ebenso ein Tipp;
// danach geht es zum nächsten Feld, ebenso mit Enter ohne markierten Vorschlag, wenn etwas getippt ist.
// Escape schließt und leert nie; Pfeil nach unten öffnet eine geschlossene Liste für den stehenden Wert
// wieder. Beim Weitertippen bleiben die letzten Vorschläge als beschäftigt stehen (kein Flackern). Die
// Liste schließt bei einem echten Tipp außerhalb (Klick, nicht schon beim Ansetzen eines Wischens) und
// beim Weitergehen mit der Tastatur, damit sie den Ort darunter nicht verdeckt. Ein Druck in den Kasten
// nimmt dem Feld den Fokus nicht; nennt der Browser beim Tipp auf den Link kein Fokusziel, bleibt der
// Kasten offen, damit der Link bedienbar bleibt. Ein Tipp hält den Kasten bis zu seinem Klick: so trifft
// der Klick die angetippte Zeile, auch wenn inzwischen eine neue Antwort da ist. Angesagt wird über eine immer eingehängte, unsichtbare
// Region: die Anzahl, wenn sie sich ändert, und der Ausgang der Übernahme — nie der getippte Anfang
// oder ein Straßenname. Sichtbare Sätze sind nicht live, sie beschreiben das Feld.
export function StreetField({
  api,
  onSessionExpired,
  label,
  value,
  places,
  error,
  emptyHint = null,
  inputRef,
  onChange,
  onPick,
  nextFieldRef,
  offline = false,
}: {
  readonly api: NewOrderApi;
  readonly onSessionExpired: () => void;
  readonly label: string;
  readonly value: string;
  readonly places: readonly DeliveryPlace[];
  readonly error: string | undefined;
  // Hinweis nach „Zurück zum Ausfüllen“: Das Feld darf leer bleiben, also keine Fehlermarkierung.
  readonly emptyHint?: string | null;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  readonly onPick: (suggestion: StreetSuggestion) => StreetPlaceOutcome | null;
  // Nächstes Feld nach der Straße; der Fokus geht noch im Tipp dorthin, sonst klappt am Gerät die
  // Tastatur zu.
  readonly nextFieldRef?: RefObject<HTMLInputElement | null>;
  // Keine Verbindung: nicht fragen, frei tippen; der Satz am Feld sagt warum.
  readonly offline?: boolean;
}) {
  const id = useId();
  const errorId = useId();
  const emptyId = useId();
  const noteId = useId();
  const listId = useId();
  const osmHintId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const tap = useBoxTap();
  // Getippter Anfang, nach dem gesucht wird; leer, sobald die Liste geschlossen ist (Wahl, Escape,
  // Tippen außerhalb, Weitergehen). So fragt eine übernommene Straße nicht erneut.
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<number | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  // Wächst bei Pfeil nach unten auf die geschlossene Liste: ein echter Neuversuch für den stehenden Wert.
  const [attempt, setAttempt] = useState(0);
  const search = useStreetSearch(
    api,
    offline ? '' : query,
    onSessionExpired,
    STREET_SEARCH_DELAY_MS,
    attempt,
  );

  // Während der Tipp-Pause und der Anfrage bleiben die letzten Vorschläge stehen, ebenso vom Ansetzen
  // eines Tipps im Kasten bis zu seinem Klick. Ersetzt eine neue Antwort die Liste, ist keine Zeile mehr aktiv — Enter
  // übernähme sonst eine Zeile, die nie angesagt wurde.
  const fresh =
    search.kind === 'results'
      ? search.suggestions
      : search.kind === 'loading'
        ? null
        : NO_SUGGESTIONS;
  const [kept, setKept] = useState(NO_SUGGESTIONS);
  if (fresh !== null && fresh !== kept && !tap.holding) {
    setKept(fresh);
    setActive(null);
  }
  const busy = fresh === null && kept.length > 0;
  const shown = distinctShown(tap.holding ? kept : (fresh ?? kept), places);
  const open = shown.length > 0;
  const activeIndex = open && active !== null && active < shown.length ? active : null;
  const optionId = (index: number) => `${listId}-${index}`;
  const searching = query !== '';

  const announce = (text: string) => setSaid((previous) => ({ text, id: (previous?.id ?? 0) + 1 }));

  // Den Wechsel der Verbindung sagt die Hülle an. Kommt nach der Rückkehr für denselben Anfang dieselbe
  // Liste (oder derselbe leere Ausgang) wieder, ist das nichts Neues: bis zur ersten Antwort danach bleibt
  // das Feld still (`resumedFor` hält den Anfang). Ein neu getippter Anfang wird wie gewohnt angesagt.
  const [seenOffline, setSeenOffline] = useState(offline);
  const [storedResumedFor, setResumedFor] = useState<string | null>(null);
  // Schon in diesem Zeichnen gültig: die gemerkte Antwort kann im selben Zeichnen wieder dastehen.
  let resumedFor = storedResumedFor;
  if (seenOffline !== offline) {
    setSeenOffline(offline);
    resumedFor = !offline && searching ? query : null;
    setResumedFor(resumedFor);
  }
  const resumed = resumedFor !== null && resumedFor === query;
  if (resumedFor !== null && (!resumed || (search.kind !== 'idle' && search.kind !== 'loading'))) {
    setResumedFor(null);
  }

  // Die Anzahl wird angesagt, sobald die Liste aufgeht oder sich die Zahl ändert — nicht bei jeder
  // Antwort mit gleicher Zahl.
  const [countSaid, setCountSaid] = useState(0);
  if (shown.length !== countSaid) {
    setCountSaid(shown.length);
    if (shown.length > 0 && !resumed) announce(countAnnouncement(shown.length));
  }

  // Leer, gebremst oder Fehler wird einmal je Wechsel des Ausgangs angesagt, nie beim Nachladen.
  const outcome = quietOutcome(search);
  const [outcomeSaid, setOutcomeSaid] = useState<QuietOutcome | null>(null);
  if (outcome !== undefined && outcome !== outcomeSaid) {
    setOutcomeSaid(outcome);
    if (outcome !== null && !resumed) announce(QUIET_ANNOUNCEMENT[outcome]);
  }

  // Der sichtbare Satz springt beim Nachladen nicht; er geht erst mit Vorschlägen oder mit dem Ende
  // der Suche.
  const liveNote = search.kind === 'loading' ? undefined : streetSearchNote(search);
  const [keptNote, setKeptNote] = useState<string | null>(null);
  if (liveNote !== undefined && liveNote !== keptNote) setKeptNote(liveNote);
  const note = useNoteInOutage(offline, liveNote === undefined ? keptNote : liveNote);

  const close = () => {
    setQuery('');
    setActive(null);
    tap.forget();
  };

  // Nur ein echter Tipp außerhalb schließt (Klick); ein Wischen, das nur ansetzt, lässt offen.
  useEffect(() => {
    if (!searching) return;
    const onClick = (event: MouseEvent) => {
      const wrap = wrapRef.current;
      if (wrap !== null && event.target instanceof Node && wrap.contains(event.target)) return;
      setQuery('');
      setActive(null);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [searching]);

  // Beim Öffnen den ganzen Kasten samt Fußzeile in Sicht holen (Bildschirmtastatur, kleine Höhe), danach
  // das Feld: in einem niedrigen Scrollbereich (feste Höhe) schöbe der Kasten allein das Feld, in das
  // gerade getippt wird, aus dem Bild. Ältere Browser und die Testumgebung kennen `scrollIntoView` nicht
  // immer.
  useEffect(() => {
    const box = boxRef.current;
    if (!open || box === null || typeof box.scrollIntoView !== 'function') return;
    box.scrollIntoView({ block: 'nearest' });
    inputRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, inputRef]);

  // Die aktive Zeile bleibt in der scrollenden Liste sichtbar. Nur die Liste rollt: `scrollIntoView`
  // schöbe auch den Kunden-Schritt und die Seite, und das Feld, in dem getippt wird, rutschte aus dem
  // Bild.
  useEffect(() => {
    const list = listRef.current;
    if (activeIndex === null || list === null) return;
    const option = list.children.item(activeIndex);
    if (option === null) return;
    const clipTop = list.getBoundingClientRect().top + list.clientTop;
    const rect = option.getBoundingClientRect();
    list.scrollTop = nearestScrollTop(
      list.scrollTop,
      { top: clipTop, bottom: clipTop + list.clientHeight },
      { top: rect.top, bottom: rect.bottom },
    );
  }, [activeIndex]);

  const pick = (suggestion: StreetSuggestion) => {
    const outcome = onPick(suggestion);
    if (outcome === null) return;
    close();
    announce(pickAnnouncement(outcome, placeOf(suggestion, places)));
    (nextFieldRef ?? inputRef).current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Während einer Eingabe mit Kompositionshilfe gehören die Tasten der Hilfe.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' && !open) {
      // Geschlossen: für den stehenden Wert wieder suchen (auch Alt + Pfeil nach unten), nach leerer
      // Antwort oder Fehler mit einer neuen Anfrage, deren Ausgang wieder angesagt wird. Läuft die
      // Suche schon, wartet sie weiter — ein zweiter Druck bricht sie nicht ab.
      if (value.trim().length < MIN_STREET_PREFIX_LENGTH) return;
      event.preventDefault();
      if (search.kind === 'loading') return;
      setQuery(value);
      setActive(null);
      setOutcomeSaid(null);
      setAttempt((previous) => previous + 1);
      return;
    }
    if (event.key === 'ArrowDown' && !event.altKey) {
      event.preventDefault();
      setActive(activeIndex === null ? 0 : Math.min(activeIndex + 1, shown.length - 1));
      return;
    }
    if (event.key === 'ArrowUp' && open) {
      event.preventDefault();
      setActive(activeIndex === null ? shown.length - 1 : Math.max(activeIndex - 1, 0));
      return;
    }
    if (event.key === 'Enter' && activeIndex !== null) {
      const chosen = shown[activeIndex];
      if (chosen === undefined) return;
      event.preventDefault();
      pick(chosen.suggestion);
      return;
    }
    // Ohne markierten Vorschlag: frei Getipptes bleibt stehen, weiter zum nächsten Feld. Nur aus
    // Leerzeichen zählt als leer.
    if (event.key === 'Enter' && value.trim() !== '') {
      event.preventDefault();
      close();
      nextFieldRef?.current?.focus();
      return;
    }
    if (event.key === 'Escape' && searching) {
      // Nur die Liste schließen; das Feld behält den getippten Wert. Ohne offene Liste nimmt Escape nur
      // den Satz am Feld weg und gehört weiter der Seite.
      if (open) {
        event.preventDefault();
        event.stopPropagation();
      }
      close();
    }
  };

  // Escape auf dem Link im Kasten schließt ebenso und bringt den Fokus zurück ins Straßenfeld.
  const onBoxKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
    inputRef.current?.focus();
  };

  // Zeile unter dem Finger beim Ansetzen; `null` außerhalb einer Zeile (Link, Rand).
  const rowKeyAt = (target: EventTarget): string | null => {
    const row = target instanceof Element ? target.closest('[role="option"]') : null;
    return row?.getAttribute('data-key') ?? null;
  };

  // Weitergehen (Tab, anderes Feld) schließt; der Link zu OpenStreetMap gehört noch dazu. Mobiles Safari
  // nennt beim Tipp auf einen Link kein Ziel — dann zählt, dass der Zeiger im Kasten angesetzt hat.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    if (next === null && tap.pressedInBox()) return;
    if (searching) close();
  };

  return (
    <div className="field" ref={wrapRef} onBlur={onBlur}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="field__box">
        <input
          ref={inputRef}
          id={id}
          className="field__input"
          type="text"
          role="combobox"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={ADDRESS_FIELD_LIMIT.street}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={activeIndex === null ? undefined : optionId(activeIndex)}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(
            error === undefined ? null : errorId,
            emptyHint === null ? null : emptyId,
            note === null ? null : noteId,
          )}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setQuery(event.target.value);
            setActive(null);
            tap.forget();
          }}
          onKeyDown={onKeyDown}
        />
        {open ? (
          // Ein Druck in den Kasten nimmt dem Feld den Fokus nicht (die Bildschirmtastatur bleibt);
          // gewählt wird beim Loslassen (Klick), damit Wischen in der Liste nichts übernimmt. Bedient
          // wird der Kasten über die Combobox und den Link, nicht über ihn selbst.
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <div
            ref={boxRef}
            className="sug sug--stack street__sug"
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={(event) => tap.press(rowKeyAt(event.target), event.pointerId)}
            onKeyDown={onBoxKeyDown}
          >
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              // Die Zeilen erreicht man über die Combobox; die scrollende Liste ist kein eigener Tab-Halt.
              tabIndex={-1}
              className="street__list"
              aria-label={STREET_SUGGESTIONS_LABEL}
              aria-busy={busy || undefined}
            >
              {shown.map((item, index) => (
                // Bedienbar über die Combobox (Pfeiltasten, Enter); ein eigener Fokus je Zeile
                // widerspräche `aria-activedescendant`.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <li
                  key={item.key}
                  data-key={item.key}
                  id={optionId(index)}
                  role="option"
                  className="sug__opt"
                  aria-selected={index === activeIndex}
                  onClick={(event) => {
                    if (tap.takesClick(item.key, event)) pick(item.suggestion);
                  }}
                >
                  {item.suggestion.street}
                  {item.place === undefined ? null : (
                    // Der Trenner macht den Namen der Zeile zu „Straße, Ort“; das Leerzeichen dahinter
                    // steht als eigener Knoten, weil die Namensberechnung den Rand eines Elements kürzt.
                    <>
                      <span className="visually-hidden">, </span> <span>{item.place.name}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <p className="street__osm">
              {/* Nicht in der Tab-Folge: Inhalte des aufklappenden Kastens gehören bei einer Combobox
                  nicht dazu, Tab geht vom Feld direkt weiter. Der Hinweis bleibt sichtbar und tippbar. */}
              <a
                tabIndex={-1}
                href={OPENSTREETMAP_ATTRIBUTION.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-describedby={osmHintId}
              >
                {OPENSTREETMAP_ATTRIBUTION.text}
                <ExternalIcon />
              </a>
              {/* Nur Beschreibung des Links (`aria-describedby` liest auch Verborgenes), damit der
                  Satz beim Lesen des Kastens nicht ein zweites Mal kommt. */}
              <span id={osmHintId} hidden>
                {OPENS_IN_BROWSER}
              </span>
            </p>
          </div>
        ) : null}
      </div>
      {error === undefined ? null : (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
      {emptyHint === null ? null : (
        <p className="warn-note" id={emptyId}>
          {emptyHint}
        </p>
      )}
      {note === null ? null : (
        <p className="field__hint" id={noteId}>
          {note}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {said === null ? null : <span key={said.id}>{said.text}</span>}
      </p>
    </div>
  );
}
