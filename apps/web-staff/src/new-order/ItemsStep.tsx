import type { MouseEvent, ReactNode, RefObject } from 'react';
import type { MenuItemSuggestion, OrderingMenuItem, OrderingMenuVariant } from '@fluvo/schemas';
import { useOutageCause } from '../connectivity/outage-cause';
import { useInOperatorAccess } from '../operator/write-lock';
import { articleCount } from './draft-label';
import { ItemSearchField, ItemSearchResults, NO_SELECTABLE_TEXT } from './ItemSearch';
import { choiceAskAfterAdd, sheetForNewChoice, withSize } from './line-choices';
import { hitStateText, type ItemOnMenu } from './menu-entries';
import {
  ItemRow,
  menuOfflineText,
  MenuPanel,
  UNAVAILABLE_TEXT,
  itemLabel,
  unavailableHint,
  type MenuState,
} from './MenuPanel';
import { searchOutageText } from './announcements';
import { addItem, type DraftEdit, type OrderDraft, type PieceGroup } from './order-draft';
import { changedLineId } from './reveal-line';
import type { useDraftFocusRefs } from './use-draft-focus';
import type { ItemsStepState, SearchAnswer } from './use-items-step';

// Schritt „Artikel“ der Seite „Neue Bestellung“: Überschrift der Karte, Suchfeld, darunter die Karte oder
// die Treffer. Ohne eigenen Zustand: Begriff, Kategorie und gesperrten Artikel hält die Seite
// (`useItemsStepState`), die Refs gehören ihrem Fokus-Verteiler. Das Suchfeld steht immer an derselben
// Stelle, damit Fokus, Inhalt und Cursor jeden Wechsel der Suche überstehen.

// Was eine Änderung am Entwurf braucht: den Stand beim Zeichnen, das Anwenden (mit Meldung an einer
// Grenze) und die Ansage.
interface DraftEditing {
  readonly draft: OrderDraft;
  readonly apply: (edit: DraftEdit) => OrderDraft | null;
  readonly say: (text: string) => void;
}

// Was ein Tipp auf eine Größe braucht.
interface Adding extends DraftEditing {
  readonly state: ItemsStepState;
  readonly onChoiceSheet: (group: PieceGroup) => void;
  readonly searchInputRef: RefObject<HTMLInputElement | null>;
}

function addToTicket(
  { draft, apply, say, state, onChoiceSheet, searchInputRef }: Adding,
  item: OrderingMenuItem,
  variant: OrderingMenuVariant,
  fromSearch = false,
): void {
  const { revealBlockedRef, revealLineRef, setBlockedItemId } = state;
  if (!item.available) {
    revealBlockedRef.current = true;
    setBlockedItemId(item.id);
    say(`${itemLabel(item)} ist ${UNAVAILABLE_TEXT}. Eine Alternative anbieten.`);
    return;
  }
  // Mit Pflicht-Auswahl (ADR 0055) immer eine neue Position, und das Blatt öffnet sich mit der Wahl oben.
  const needsChoice = item.choice_groups.length > 0;
  const next = apply(addItem(draft, item.id, variant.id, needsChoice));
  if (next === null) return;
  revealLineRef.current = changedLineId(draft.lines, next.lines);
  setBlockedItemId(null);
  const opened = sheetForNewChoice(next, revealLineRef.current, item);
  if (opened !== null) {
    onChoiceSheet(opened);
    say(`${itemLabel(item)} aufgenommen. ${articleCount(next)} Artikel.${choiceAskAfterAdd(item)}`);
    return;
  }
  // Mit der Zahl der Artikel, nie mit einem Betrag (den nennt nur der Server).
  say(`${withSize(itemLabel(item), variant.name)} aufgenommen. ${articleCount(next)} Artikel`);
  // Treffer bleiben stehen (zweiter Tipp, andere Größe); wer weitertippt, ersetzt den Begriff.
  if (fromSearch) {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }
}

// Eine Zeile der Treffer: mit Größen aus der geladenen Karte, sonst ohne Größen mit dem Stand der Karte.
function hitRow(
  hit: MenuItemSuggestion,
  menuItems: ReadonlyMap<string, ItemOnMenu>,
  menuState: MenuState,
  blockedItemId: string | null,
  add: (item: OrderingMenuItem, variant: OrderingMenuVariant, fromSearch?: boolean) => void,
  showCategory: (categoryId: string) => void,
): ReactNode {
  const known = menuItems.get(hit.item_id);
  if (known === undefined) {
    return (
      <li key={hit.item_id} className="item item--off">
        <span className="item__no">{hit.item_number ?? ''}</span>
        <span className="item__name">
          {hit.name}
          <span className="item__state">{hitStateText(menuState)}</span>
        </span>
      </li>
    );
  }
  // Die Suche ist frischer als die einmal geladene Karte: ihr „aus“ gilt.
  const item = { ...known.item, available: hit.available };
  return (
    <ItemRow
      key={item.id}
      item={item}
      onAdd={(chosen, variant) => add(chosen, variant, true)}
      blocked={
        item.id === blockedItemId ? (
          <>
            <p className="blocked item__blocked">{unavailableHint(item)}</p>
            <button
              type="button"
              className="btn item__alt"
              onClick={() => showCategory(known.categoryId)}
            >
              {known.categoryName} zeigen
            </button>
          </>
        ) : null
      }
    />
  );
}

export function ItemsStep({
  headingId,
  focus,
  state,
  answer,
  menu,
  menuItems,
  edit,
  onChoiceSheet,
}: {
  readonly headingId: string;
  readonly focus: Pick<
    ReturnType<typeof useDraftFocusRefs>,
    'menuHeadingRef' | 'searchInputRef' | 'requestFocus'
  >;
  readonly state: ItemsStepState;
  readonly answer: SearchAnswer;
  readonly menu: { readonly state: MenuState; readonly retry: () => void };
  readonly menuItems: ReadonlyMap<string, ItemOnMenu>;
  readonly edit: DraftEditing;
  readonly onChoiceSheet: (group: PieceGroup) => void;
}) {
  const { menuHeadingRef: headingRef, searchInputRef, requestFocus } = focus;
  const { offline, query, setQuery, search, resultsRef } = state;
  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  const { chosenCategoryId, setChosenCategoryId, blockedItemId, setBlockedItemId } = state;
  const { lastReady, forgetSearchSaid } = answer;
  const { say } = edit;
  const adding = { ...edit, state, onChoiceSheet, searchInputRef };
  const add = (item: OrderingMenuItem, variant: OrderingMenuVariant, fromSearch = false) =>
    addToTicket(adding, item, variant, fromSearch);

  const chooseCategory = (categoryId: string) => {
    setChosenCategoryId(categoryId);
    setBlockedItemId(null);
  };

  const changeQuery = (next: string) => {
    setQuery(next);
    setBlockedItemId(null);
  };

  const clearSearch = () => {
    setQuery('');
    setBlockedItemId(null);
    searchInputRef.current?.focus();
    say('Suche geleert');
  };

  // Vom Treffer „momentan aus“ zu den Alternativen seiner Kategorie.
  const showCategory = (categoryId: string) => {
    setChosenCategoryId(categoryId);
    setQuery('');
    setBlockedItemId(null);
    requestFocus({ category: categoryId });
  };

  const retrySearch = () => {
    // Ein erneuter Fehler ist eine neue Nachricht: wieder ansagen.
    forgetSearchSaid();
    search.retry();
    // Der Knopf verschwindet; weiter geht es im Feld.
    searchInputRef.current?.focus();
  };

  const keepTyping = (event: MouseEvent<HTMLDivElement>) => {
    const field = searchInputRef.current;
    if (field === null || document.activeElement !== field) return;
    if (event.target instanceof Element && event.target.closest('button') !== null) {
      event.preventDefault();
    }
  };

  const retryMenu = () => {
    menu.retry();
    // Der Knopf verschwindet beim Laden; die Überschrift der Karte bleibt.
    headingRef.current?.focus();
  };

  // Stand der Karte über den Treffern, solange sie nicht bereit ist: die Treffer brauchen ihre Größen.
  // Offline hilft „Karte neu laden“ nicht; nach der Rückkehr lädt die Seite selbst neu.
  const hitsMenuNote = () =>
    menu.state.kind === 'loading' ? (
      <p className="results__head">Karte wird geladen…</p>
    ) : menu.state.kind === 'failed' && offline ? (
      <p className="results__head">{menuOfflineText(withPaper, cause)}</p>
    ) : menu.state.kind === 'failed' ? (
      <div className="menu__state">
        <p>
          <b>Karte nicht geladen.</b> Ohne Karte lassen sich Treffer nicht aufnehmen.
        </p>
        <button
          type="button"
          className="btn btn--primary"
          data-refocus="search"
          onClick={retryMenu}
        >
          Karte neu laden
        </button>
      </div>
    ) : null;

  return (
    <section aria-labelledby={headingId} className="panel">
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className="visually-hidden">
        Karte
      </h2>
      <ItemSearchField
        query={query}
        inputRef={searchInputRef}
        resultsRef={resultsRef}
        onChange={changeQuery}
        onClear={clearSearch}
        onNoSelectable={() => say(NO_SELECTABLE_TEXT)}
      />
      {/* Tippen bleibt Tippen (Prototyp): ein Tipp auf einen Knopf nimmt dem Suchfeld den Fokus
          nicht, die Bildschirmtastatur bleibt offen. Tastatur und Vorleser bleiben unberührt. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- nur das Halten des Fokus beim Antippen, keine eigene Bedienung */}
      <div ref={resultsRef} className="results" onMouseDown={keepTyping}>
        {query.trim() !== '' && offline ? (
          <p className="results__head">{searchOutageText(cause)}</p>
        ) : query.trim() === '' ? (
          <MenuPanel
            state={menu.state}
            offline={offline}
            chosenCategoryId={chosenCategoryId}
            blockedItemId={blockedItemId}
            onChooseCategory={chooseCategory}
            onAdd={(item, variant) => add(item, variant)}
            onRetry={retryMenu}
          />
        ) : (
          <ItemSearchResults
            state={search.state}
            lastReady={lastReady}
            rows={(suggestions) =>
              suggestions.map((hit) =>
                hitRow(hit, menuItems, menu.state, blockedItemId, add, showCategory),
              )
            }
            menuNote={hitsMenuNote()}
            onRetry={retrySearch}
          />
        )}
      </div>
    </section>
  );
}
