import { useId, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { MAX_MENU_QUERY_LENGTH, type MenuItemSuggestion } from '@fluvo/schemas';
import { CloseIcon, SearchIcon } from '../icons';
import { failureTitle } from '../orders/OverviewNotes';
import type { MenuSearchState } from './use-menu-search';

// Suchfeld der Seite „Neue Bestellung“ (Baustein `ItemSearch`, Prototyp annahme-bestellung `.search`):
// „Artikel · Nummer oder Name“ links oben über der Karte. Das Feld wird nur einmal gezeichnet; Cursor
// und Bildschirmtastatur bleiben beim Tippen erhalten. Ohne Autovervollständigen und Rechtschreibprüfung
// — der Begriff gehört in keinen Speicher des Browsers. Enter oder Pfeil nach unten führt zur ersten
// wählbaren Größe (nimmt aber nichts auf); gibt es keine, sagt die Seite es an. Escape und „Suche
// leeren“ leeren. Die Treffer (`rows`) zeichnet die Seite; dieser Teil nennt Zahl, Stand und Grund.
// Während eine neue Suche läuft, bleiben die bisherigen Treffer mit ihrem eigenen Begriff stehen
// (kein Flackern), daneben dezent „sucht …“ — nie stehen Treffer unter einem anderen Begriff.

export const ITEM_SEARCH_LABEL = 'Artikel · Nummer oder Name';

// Eine Größe, die sich aufnehmen lässt: nicht „momentan aus“, nicht ohne Karte.
export const SELECTABLE_SIZE = '.item:not(.item--off) .item__acts .btn:not([aria-disabled="true"])';

export function ItemSearchField({
  query,
  inputRef,
  resultsRef,
  onChange,
  onClear,
  onNoSelectable,
}: {
  readonly query: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  // Bereich der Treffer: dort sucht Enter die erste wählbare Größe.
  readonly resultsRef: RefObject<HTMLElement | null>;
  readonly onChange: (query: string) => void;
  readonly onClear: () => void;
  readonly onNoSelectable: () => void;
}) {
  const id = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Während einer Eingabe mit Kompositionshilfe gehören die Tasten der Hilfe.
    if (event.nativeEvent.isComposing) return;
    if ((event.key === 'Enter' || event.key === 'ArrowDown') && query.trim() !== '') {
      event.preventDefault();
      const first = resultsRef.current?.querySelector<HTMLElement>(SELECTABLE_SIZE);
      if (first === null || first === undefined) onNoSelectable();
      else first.focus();
      return;
    }
    if (event.key === 'Escape' && query !== '') {
      // Sonst leert der Browser das Feld selbst, ohne Ansage und ohne die Kategorien zu zeigen.
      event.preventDefault();
      event.stopPropagation();
      onClear();
    }
  };
  return (
    <div className="search" role="search" aria-label="Artikel suchen">
      <label className="field__label" htmlFor={id}>
        {ITEM_SEARCH_LABEL}
      </label>
      <div className="search__box">
        <SearchIcon />
        <input
          ref={inputRef}
          id={id}
          className="search__input"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={MAX_MENU_QUERY_LENGTH}
          placeholder="z. B. 23 oder Salami"
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {query !== '' ? (
          <button type="button" className="btn search__clear" onClick={onClear}>
            <CloseIcon />
            <span className="visually-hidden">Suche leeren</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export const SEARCH_LIMITED_TEXT =
  'Suche kurz gebremst. Gleich weitertippen oder die Suche leeren und über die Kategorien wählen.';

export const SEARCH_INVALID_TEXT = 'Der Begriff enthält Zeichen, die nicht gehen. Neu tippen.';

export function searchFailedText(state: Extract<MenuSearchState, { kind: 'failed' }>): string {
  return `${failureTitle(state.failure)}. Die Suche ging nicht.`;
}

export const NO_SELECTABLE_TEXT = 'Kein wählbarer Treffer.';

type ReadySearch = Extract<MenuSearchState, { readonly kind: 'ready' }>;

// Kopfzeile und Liste zu einer Antwort; `busy`: eine neuere Suche läuft schon.
function Hits({
  answer,
  busy,
  rows,
  menuNote,
}: {
  readonly answer: ReadySearch;
  readonly busy: boolean;
  readonly rows: (suggestions: readonly MenuItemSuggestion[]) => ReactNode;
  readonly menuNote: ReactNode;
}) {
  const count = answer.suggestions.length;
  const busyNote = busy ? <span className="results__busy"> · sucht …</span> : null;
  if (count === 0) {
    return (
      <p className="results__head">
        Kein Artikel zu „{answer.query}“. Nummer prüfen oder den Namen tippen.{busyNote}
      </p>
    );
  }
  return (
    <>
      <p className="results__head">
        {count} Treffer für „{answer.query}“{busyNote}
      </p>
      {menuNote}
      <ul className="items" aria-label="Treffer">
        {rows(answer.suggestions)}
      </ul>
    </>
  );
}

export function ItemSearchResults({
  state,
  lastReady,
  rows,
  menuNote,
  onRetry,
}: {
  readonly state: MenuSearchState;
  // Letzte Antwort (zu ihrem eigenen Begriff): bleibt stehen, solange eine neue Suche läuft.
  readonly lastReady: ReadySearch | null;
  readonly rows: (suggestions: readonly MenuItemSuggestion[]) => ReactNode;
  // Stand der Karte, solange sie nicht bereit ist (die Treffer brauchen ihre Größen).
  readonly menuNote: ReactNode;
  readonly onRetry: () => void;
}) {
  switch (state.kind) {
    case 'idle':
    case 'expired':
      return null;
    case 'pending':
      return lastReady === null ? (
        <p className="results__head">Suche läuft …</p>
      ) : (
        <Hits answer={lastReady} busy rows={rows} menuNote={menuNote} />
      );
    case 'rate_limited':
      return <p className="results__head">{SEARCH_LIMITED_TEXT}</p>;
    case 'invalid':
      return <p className="results__head">{SEARCH_INVALID_TEXT}</p>;
    case 'failed':
      return (
        <div className="menu__state">
          <p>
            <b>{failureTitle(state.failure)}.</b> Die Suche ging nicht.
          </p>
          <button
            type="button"
            className="btn btn--primary"
            data-refocus="search"
            onClick={onRetry}
          >
            Erneut suchen
          </button>
        </div>
      );
    case 'ready':
      return <Hits answer={state} busy={false} rows={rows} menuNote={menuNote} />;
    default: {
      const unknown: never = state;
      return unknown;
    }
  }
}

export function hitsAnnouncement(count: number): string {
  return count === 0 ? 'Kein Treffer' : `${count} Treffer`;
}
