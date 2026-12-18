import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  MAX_POSITION_OPTIONS,
  normalizeSearchText,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
} from '@fluvo/schemas';
import { ChevronIcon, CloseIcon, MinusIcon, SearchIcon, TickIcon } from '../icons';
import { formatCents } from '../orders/format';
import { shownVariantName } from './line-choices';
import type { DraftLine } from './order-draft';

// Extras im Positionsblatt (Baustein `.checks`/`.check`, Prototyp annahme-bestellung `extraList`): eine
// aufklappbare Kästchen-Liste, deren Feld selbst die Suche ist. Zu steht ein Knopf im Aussehen der Auswahlliste
// von „Ohne“ und nennt, was gewählt ist („2 gewählt: …“, Reihenfolge der Karte); beim Öffnen des Blatts und nach
// einem Stückwechsel ist sie zu. Ein Tipp klappt auf: An derselben Stelle steht dann das Suchfeld mit dem Fokus
// und rechts ein Pfeil-Knopf zum Zuklappen, bei jeder Zahl von Extras; darunter je Extra mit Aufpreis für die
// gewählte Größe ein Kästchen mit Name und Aufpreis aus der Karte, nur zur Anzeige (Regel 5: die Summe nennt der
// Server). Ein Tipp hakt an oder ab, die Liste bleibt offen, bis sie zugeklappt wird, damit mehrere Extras in
// einem Zug gehen. Zuklappen leert die Suche und gibt dem Knopf den Fokus; Escape im Suchfeld leert nur die Suche.
// Der Stand gilt über die Ziel-Stücke: Bei „Alle“ ist ein Extra an nur einem Teil der Stücke gemischt („bei n von
// m Stücken“), ein Tipp hakt es dann bei allen an. Ein gewähltes Extra, das nicht mehr auf der Karte steht oder
// für diese Größe keinen Preis hat, steht am Ende und lässt sich nur abhaken (der Server lehnte es sonst ab). Hat
// ein Ziel-Stück ohne ein Extra schon die Höchstzahl, ist dessen Kästchen `aria-disabled` und bleibt antippbar:
// Der Grund steht über der Liste, ein Tipp ändert nichts (alles oder nichts), und die Seite sagt an, welches Stück
// voll ist. Die Suche filtert am Wortanfang; Gewähltes, das sie nicht trifft, steht unter „Schon gewählt“. Die
// Trefferzeile ist eine Statusmeldung und beschreibt das Suchfeld: ohne Suchtext nennt sie die Zahl der Extras
// („8 Extras“, „1 Extra“; was nicht mehr auf der Karte steht, zählt nicht), beim Tippen „2 von 8 Extras“ oder
// „Kein Extra mit …“, erst nach kurzer Ruhe; nach dem Leeren sofort wieder die Zahl. Der Fokus bleibt auf der
// getippten Zeile; fällt sie aus der Liste, geht er auf die Überschrift; „Suche leeren“ führt ins Feld. Jeder
// Knopf hat den Tipp-Schutz der Blätter.

export const EXTRAS_LIMIT_TEXT = `Höchstens ${MAX_POSITION_OPTIONS} Extras je Position.`;
export const GONE_EXTRA_TEXT = 'Extra nicht mehr auf der Karte';

// Ruhe nach dem letzten Tastendruck, bevor die Trefferzeile sich ändert: Vorleser zählen so nicht jede Taste
// (wie die Suche auf „Heute“).
const HITS_ANNOUNCE_MS = 400;

// Wortanfang mit der Such-Normalisierung der Artikelsuche: „sal“ trifft „Scharfe Salami“, „ami“ nicht. `query`
// ist schon normalisiert.
function hits(name: string, query: string): boolean {
  return (
    query === '' ||
    normalizeSearchText(name)
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => word.startsWith(query))
  );
}

export function surchargeFor(option: OrderingMenuOption, variantId: string): number | null {
  return option.surcharges.find((entry) => entry.variant_id === variantId)?.surcharge_cents ?? null;
}

// Stand über die Ziel-Stücke: bei „Alle“ kann ein Extra an einem Teil der Stücke hängen.
type ExtraState = 'true' | 'false' | 'mixed';

interface ExtraRow {
  readonly id: string;
  // `null`: nicht mehr auf der Karte.
  readonly option: OrderingMenuOption | null;
  // `null`: kein Aufpreis für diese Größe (oder nicht mehr auf der Karte).
  readonly surcharge: number | null;
  // So viele Ziel-Stücke haben es.
  readonly have: number;
  readonly state: ExtraState;
  // Ein Ziel-Stück ohne dieses Extra hat schon die Höchstzahl: Anhaken ginge nur bei einem Teil, also gar nicht.
  readonly blocked: boolean;
}

// Erst die Extras dieser Größe in der Reihenfolge der Karte, dann gewählte ohne Preis, zuletzt verschwundene.
function rowsOf(
  item: OrderingMenuItem,
  variantId: string,
  targets: readonly DraftLine[],
): readonly ExtraRow[] {
  const row = (id: string, option: OrderingMenuOption | null, surcharge: number | null) => {
    const have = targets.filter((piece) => piece.optionIds.includes(id)).length;
    const state: ExtraState = have === 0 ? 'false' : have === targets.length ? 'true' : 'mixed';
    // Ohne Preis oder Karte geht nur Abhaken; das ist nie gesperrt.
    const addable = surcharge !== null && state !== 'true';
    const blocked =
      addable &&
      targets.some(
        (piece) => !piece.optionIds.includes(id) && piece.optionIds.length >= MAX_POSITION_OPTIONS,
      );
    return { id, option, surcharge, have, state, blocked };
  };
  const held = (id: string) => targets.some((piece) => piece.optionIds.includes(id));
  const priced = item.options.flatMap((option) => {
    const surcharge = surchargeFor(option, variantId);
    return surcharge === null ? [] : [row(option.id, option, surcharge)];
  });
  const unpriced = item.options
    .filter((option) => held(option.id) && surchargeFor(option, variantId) === null)
    .map((option) => row(option.id, option, null));
  const goneIds = [...new Set(targets.flatMap((piece) => piece.optionIds))].filter(
    (id) => !item.options.some((option) => option.id === id),
  );
  return [...priced, ...unpriced, ...goneIds.map((id) => row(id, null, null))];
}

// Zusatz an einem gewählten Extra ohne Preis für die gezeigte Größe.
function noPriceTextOf(variant: OrderingMenuVariant): string {
  return shownVariantName(variant.name) === null
    ? 'kein Preis — abwählen'
    : `für „${variant.name}“ kein Preis — abwählen`;
}

// Was zu im Knopf steht: jedes Extra, das mindestens ein Ziel-Stück hat, in der Reihenfolge der Karte, dahinter
// was nicht mehr auf der Karte steht.
function summaryOf(item: OrderingMenuItem, rows: readonly ExtraRow[]): string {
  const chosen = [
    ...item.options
      .filter((option) => rows.some((row) => row.id === option.id && row.state !== 'false'))
      .map((option) => option.name),
    ...rows.filter((row) => row.option === null).map(() => GONE_EXTRA_TEXT),
  ];
  return chosen.length === 0
    ? '+ Extra hinzufügen'
    : `${chosen.length} gewählt: ${chosen.join(', ')}`;
}

// Was die Suche zeigt: die Treffer, Gewähltes ohne Treffer und die Trefferzeile, die erst dem beruhigten Suchtext
// folgt.
function searchView(
  rows: readonly ExtraRow[],
  query: string,
  settled: string,
): {
  readonly shown: readonly ExtraRow[];
  readonly kept: readonly ExtraRow[];
  readonly countText: string;
} {
  const term = normalizeSearchText(query);
  // Was nicht mehr auf der Karte steht, hat keinen Namen und trifft nie; es steht dann unter „Schon gewählt“.
  const hit = (row: ExtraRow, against: string) =>
    against === '' || (row.option !== null && hits(row.option.name, against));
  const spoken = normalizeSearchText(settled);
  const hitCount = rows.filter((row) => hit(row, spoken)).length;
  // Gezählt wird, was die Suche überhaupt treffen kann.
  const findable = rows.filter((row) => row.option !== null).length;
  return {
    shown: rows.filter((row) => hit(row, term)),
    kept: term === '' ? [] : rows.filter((row) => row.state !== 'false' && !hit(row, term)),
    // Ohne Suchtext (und bis die erste Eingabe zur Ruhe kommt) die Zahl der Extras: Das Suchfeld liest sie beim
    // Fokus als Beschreibung mit, so hört ein Vorleser beim Aufklappen, dass und wie viele Extras dastehen.
    countText:
      term === '' || spoken === ''
        ? findable === 1
          ? '1 Extra'
          : `${findable} Extras`
        : hitCount === 0
          ? `Kein Extra mit „${settled.trim()}“.`
          : `${hitCount} von ${findable} Extras`,
  };
}

// Der Knopf der zugeklappten Liste im Aussehen der Auswahlliste von „Ohne“. Der Name beginnt mit der Überschrift,
// sonst hieße er nur „2 gewählt: …“; eine lange Wahl kürzt das Bild mit Auslassung, der Name bleibt ganz.
function ExtrasToggle({
  buttonRef,
  headingId,
  bodyId,
  summary,
  onClick,
}: {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly headingId: string;
  readonly bodyId: string;
  readonly summary: string;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const summaryId = useId();
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="field__input field__select pos-extra-toggle"
        aria-labelledby={`${headingId} ${summaryId}`}
        aria-expanded={false}
        aria-controls={bodyId}
        onClick={onClick}
      >
        <span id={summaryId}>{summary}</span>
      </button>
      <ChevronIcon />
    </>
  );
}

// Eine Zeile: Kästchen (Haken, gemischt ein Strich), Name, darunter ein Zusatz, rechts der Aufpreis aus der Karte.
function ExtraCheck({
  row,
  pieces,
  noPriceText,
  limitId,
  onToggle,
}: {
  readonly row: ExtraRow;
  // Zahl der Ziel-Stücke, für „bei n von m Stücken“.
  readonly pieces: number;
  readonly noPriceText: string;
  readonly limitId: string;
  readonly onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className="check"
      role="checkbox"
      aria-checked={row.state}
      aria-disabled={row.blocked ? true : undefined}
      aria-describedby={row.blocked ? limitId : undefined}
      data-extra={row.id}
      onClick={onToggle}
    >
      <span className="check__box" aria-hidden="true">
        {row.state === 'true' ? <TickIcon /> : row.state === 'mixed' ? <MinusIcon /> : null}
      </span>{' '}
      <span className="check__name">
        {row.option?.name ?? GONE_EXTRA_TEXT}
        {row.state === 'mixed' ? (
          <>
            {' '}
            <span className="check__part">
              bei {row.have} von {pieces} Stücken
            </span>
          </>
        ) : null}
        {row.option !== null && row.surcharge === null ? (
          <>
            {' '}
            <span className="check__part">{noPriceText}</span>
          </>
        ) : null}
      </span>
      {row.surcharge === null ? null : (
        <>
          {' '}
          <span className="check__sum">{formatCents(row.surcharge)}</span>
        </>
      )}
    </button>
  );
}

// Die aufgeklappte Liste im Feld des Knopfs: Lupe, Suchfeld und rechts der Pfeil-Knopf zum Zuklappen, bei einem
// Suchtext davor „Suche leeren“. Das Feld wird nur einmal gezeichnet, Cursor und Bildschirmtastatur bleiben beim
// Tippen. Ohne Autovervollständigen und Rechtschreibprüfung wie die Artikelsuche.
function ExtraSearchField({
  inputRef,
  query,
  countId,
  bodyId,
  onChange,
  onClear,
  onCollapse,
}: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly query: string;
  // Die Trefferzeile.
  readonly countId: string;
  readonly bodyId: string;
  readonly onChange: (query: string) => void;
  readonly onClear: (event: MouseEvent) => void;
  readonly onCollapse: (event: MouseEvent) => void;
}) {
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Sonst schlösse Escape das ganze Blatt, während nur die Suche weg soll.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || query === '') return;
    event.preventDefault();
    onChange('');
  };
  return (
    <>
      <SearchIcon />
      <label className="visually-hidden" htmlFor={id}>
        Extra suchen
      </label>
      <input
        ref={inputRef}
        id={id}
        className={`field__input pos-extra-search${query === '' ? '' : ' pos-extra-search--clear'}`}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Extra suchen, z. B. Sala"
        aria-describedby={countId}
        aria-controls={bodyId}
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <span className="pos-extra-acts">
        {query === '' ? null : (
          <button type="button" className="btn pos-extra-act" onClick={onClear}>
            <CloseIcon />
            <span className="visually-hidden">Suche leeren</span>
          </button>
        )}
        <button
          type="button"
          className="btn pos-extra-act pos-extra-close"
          aria-expanded={true}
          aria-controls={bodyId}
          onClick={onCollapse}
        >
          <ChevronIcon className="icon" />
          <span className="visually-hidden">Extras zuklappen</span>
        </button>
      </span>
    </>
  );
}

export function ExtrasSection({
  item,
  variant,
  targets,
  countsTap,
  onAdd,
  onRemove,
}: {
  readonly item: OrderingMenuItem;
  // Die Größe des gezeigten Stücks: deren Aufpreise stehen da.
  readonly variant: OrderingMenuVariant;
  // Das gewählte Stück oder bei „Alle“ jedes.
  readonly targets: readonly DraftLine[];
  readonly countsTap: (event: MouseEvent) => boolean;
  // `rest`: Hinweis für die Ansage, wenn danach die Grenze erreicht ist, sonst `null`.
  readonly onAdd: (option: OrderingMenuOption, rest: string | null) => void;
  readonly onRemove: (optionId: string, name: string) => void;
}) {
  const headingId = useId();
  const bodyId = useId();
  const limitId = useId();
  const countId = useId();
  const keptId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Die zuletzt getippte Zeile: Der Fokus bleibt dort, solange es sie gibt.
  const focusRef = useRef<string | null>(null);
  // Auf- und Zuklappen und der Suchtext leben nur hier; ein anderes Gericht oder Ziel-Stück hängt den Abschnitt
  // neu ein und beginnt zu und leer.
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Der Suchtext, zu dem die Trefferzeile spricht: folgt `query` erst nach Ruhe.
  const [settled, setSettled] = useState('');

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte den
  // Merker, bevor die Zeile wegfällt.
  useLayoutEffect(() => {
    const id = focusRef.current;
    if (id === null) return;
    focusRef.current = null;
    // Nur wenn der Fokus mit der Zeile verloren ging; sonst nähme ein spätes Nachziehen ihn etwa dem Suchfeld.
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const row = sectionRef.current?.querySelector<HTMLElement>(`[data-extra="${CSS.escape(id)}"]`);
    (row ?? headingRef.current)?.focus();
  });

  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), HITS_ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const rows = rowsOf(item, variant.id, targets);
  const full = rows.some((row) => row.blocked);
  const sizeName = shownVariantName(variant.name);
  const { shown, kept, countText } = searchView(rows, query, settled);

  const expand = (event: MouseEvent) => {
    if (!countsTap(event)) return;
    // Das Suchfeld bekommt den Fokus noch im Tipp: Manche Browser öffnen die Bildschirmtastatur nur dann.
    flushSync(() => setOpen(true));
    searchRef.current?.focus();
  };

  const collapse = (event: MouseEvent) => {
    if (!countsTap(event)) return;
    // Der Pfeil-Knopf verschwindet mit dem Fokus; der Knopf steht gleich da und bekommt ihn noch im Tipp.
    flushSync(() => {
      setQuery('');
      setOpen(false);
    });
    toggleRef.current?.focus();
  };

  const clear = (event: MouseEvent) => {
    if (!countsTap(event)) return;
    setQuery('');
    searchRef.current?.focus();
  };

  const toggle = (event: MouseEvent<HTMLButtonElement>, row: ExtraRow) => {
    if (!countsTap(event)) return;
    // Beim Tippen setzt nicht jeder Browser den Fokus auf den Knopf.
    event.currentTarget.focus();
    focusRef.current = row.id;
    // Ohne Preis für diese Größe oder ohne Karte lässt es sich nur abhaken, auch wenn es gemischt steht.
    if (row.state === 'true' || row.option === null || row.surcharge === null) {
      onRemove(row.id, row.option?.name ?? GONE_EXTRA_TEXT);
      return;
    }
    // Gemischt hakt ein Tipp bei allen an. Auch gesperrt: Die Seite lehnt ab (alles oder nichts) und sagt den
    // Grund an, nichts ändert sich.
    const fullAfter = targets.some(
      (piece) =>
        !piece.optionIds.includes(row.id) && piece.optionIds.length + 1 >= MAX_POSITION_OPTIONS,
    );
    onAdd(row.option, fullAfter ? EXTRAS_LIMIT_TEXT : null);
  };

  const renderRow = (row: ExtraRow): ReactNode => (
    <ExtraCheck
      key={row.id}
      row={row}
      pieces={targets.length}
      noPriceText={noPriceTextOf(variant)}
      limitId={limitId}
      onToggle={(event) => toggle(event, row)}
    />
  );

  return (
    <section className="pos" aria-labelledby={headingId} ref={sectionRef}>
      <h3 className="form__title" id={headingId} ref={headingRef} tabIndex={-1}>
        Extras
      </h3>
      {/* Ein Kasten für beide Zustände: Das Suchfeld steht genau an der Stelle des Knopfs. */}
      <div className={open ? 'field__box pos-extra-field' : 'field__box'}>
        {open ? (
          <ExtraSearchField
            inputRef={searchRef}
            query={query}
            countId={countId}
            bodyId={bodyId}
            onChange={setQuery}
            onClear={clear}
            onCollapse={collapse}
          />
        ) : (
          <ExtrasToggle
            buttonRef={toggleRef}
            headingId={headingId}
            bodyId={bodyId}
            summary={summaryOf(item, rows)}
            onClick={expand}
          />
        )}
      </div>
      <div className="pos-extra-body" id={bodyId} hidden={!open}>
        {full ? (
          <p className="blocked" id={limitId}>
            {EXTRAS_LIMIT_TEXT}
          </p>
        ) : null}
        {/* Steht ab dem Einhängen im Baum, sonst sagt der Vorleser die erste Meldung nicht an. */}
        <p className="form__hint" id={countId} role="status">
          {countText}
        </p>
        {shown.length > 0 ? (
          <div className="checks" role="group" aria-labelledby={headingId}>
            {shown.map(renderRow)}
          </div>
        ) : null}
        {kept.length > 0 ? (
          <>
            <p className="form__hint" id={keptId}>
              Schon gewählt
            </p>
            <div className="checks" role="group" aria-labelledby={keptId}>
              {kept.map(renderRow)}
            </div>
          </>
        ) : null}
        <p className="form__hint">
          {sizeName === null ? 'Aufpreis je Stück.' : `Aufpreis für „${variant.name}“.`}
        </p>
      </div>
    </section>
  );
}
