import type { MouseEvent, RefObject } from 'react';
import type { MenuItemSuggestion, OrderingMenuItem, OrderingMenuVariant } from '@fluvo/schemas';
import { ItemSearchField, ItemSearchResults, NO_SELECTABLE_TEXT } from '../new-order/ItemSearch';
import { ItemRow, menuOfflineText, MenuPanel, unavailableHint } from '../new-order/MenuPanel';
import { useOutageCause } from '../connectivity/outage-cause';
import { searchOutageText } from '../new-order/announcements';
import { hitStateText, type ItemOnMenu } from '../new-order/NewOrderPage';
import type { useMenu } from '../new-order/use-menu';
import type { MenuSearch, MenuSearchState } from '../new-order/use-menu-search';
import { useInOperatorAccess } from '../operator/write-lock';

// Schritt „Artikel“ der Ansicht „Bestellung ändern“: Suchfeld, darunter die Karte oder die Treffer. Den Zustand
// (Begriff, Kategorie, gesperrter Artikel) hält die Ansicht: Er bleibt stehen, während der Schritt „Adresse“ offen
// ist.
export function AmendItemsPanel({
  headingId,
  query,
  offline,
  menuState,
  menuItems,
  search,
  lastReady,
  searchSaidRef,
  chosenCategoryId,
  blockedItemId,
  searchRef,
  resultsRef,
  setQuery,
  setChosenCategoryId,
  setBlockedItemId,
  say,
  add,
}: {
  readonly headingId: string;
  readonly query: string;
  readonly offline: boolean;
  readonly menuState: ReturnType<typeof useMenu>;
  readonly menuItems: ReadonlyMap<string, ItemOnMenu>;
  readonly search: MenuSearch;
  readonly lastReady: Extract<MenuSearchState, { readonly kind: 'ready' }> | null;
  readonly searchSaidRef: RefObject<string | null>;
  readonly chosenCategoryId: string | null;
  readonly blockedItemId: string | null;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly resultsRef: RefObject<HTMLDivElement | null>;
  readonly setQuery: (query: string) => void;
  readonly setChosenCategoryId: (id: string) => void;
  readonly setBlockedItemId: (id: string | null) => void;
  readonly say: (text: string) => void;
  readonly add: (
    item: OrderingMenuItem,
    variant: OrderingMenuVariant,
    fromSearch?: boolean,
  ) => void;
}) {
  // --- Suche und Treffer ---

  const hitRow = (hit: MenuItemSuggestion) => {
    const known = menuItems.get(hit.item_id);
    if (known === undefined) {
      return (
        <li key={hit.item_id} className="item item--off">
          <span className="item__no">{hit.item_number ?? ''}</span>
          <span className="item__name">
            {hit.name}
            <span className="item__state">{hitStateText(menuState.state)}</span>
          </span>
        </li>
      );
    }
    const item = { ...known.item, available: hit.available };
    return (
      <ItemRow
        key={item.id}
        item={item}
        onAdd={(chosen, variant) => add(chosen, variant, true)}
        blocked={
          item.id === blockedItemId ? (
            <p className="blocked item__blocked">{unavailableHint(item)}</p>
          ) : null
        }
      />
    );
  };

  const keepTyping = (event: MouseEvent<HTMLDivElement>) => {
    const field = searchRef.current;
    if (field === null || document.activeElement !== field) return;
    if (event.target instanceof Element && event.target.closest('button') !== null) {
      event.preventDefault();
    }
  };

  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  return (
    <section aria-labelledby={headingId} className="panel">
      <h3 id={headingId} className="visually-hidden">
        Karte
      </h3>
      <ItemSearchField
        query={query}
        inputRef={searchRef}
        resultsRef={resultsRef}
        onChange={(next) => {
          setQuery(next);
          setBlockedItemId(null);
        }}
        onClear={() => {
          setQuery('');
          setBlockedItemId(null);
          searchRef.current?.focus();
          say('Suche geleert');
        }}
        onNoSelectable={() => say(NO_SELECTABLE_TEXT)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- nur das Halten des Fokus beim Antippen, keine eigene Bedienung */}
      <div ref={resultsRef} className="results" onMouseDown={keepTyping}>
        {query.trim() !== '' && offline ? (
          <p className="results__head">{searchOutageText(cause)}</p>
        ) : query.trim() === '' ? (
          <MenuPanel
            state={menuState.state}
            offline={offline}
            chosenCategoryId={chosenCategoryId}
            blockedItemId={blockedItemId}
            onChooseCategory={(id) => {
              setChosenCategoryId(id);
              setBlockedItemId(null);
            }}
            onAdd={(item, variant) => add(item, variant)}
            onRetry={menuState.retry}
          />
        ) : (
          <ItemSearchResults
            state={search.state}
            lastReady={lastReady}
            rows={(suggestions) => suggestions.map(hitRow)}
            menuNote={
              menuState.state.kind === 'failed' && offline ? (
                <p className="results__head">{menuOfflineText(withPaper, cause)}</p>
              ) : null
            }
            onRetry={() => {
              searchSaidRef.current = null;
              search.retry();
              searchRef.current?.focus();
            }}
          />
        )}
      </div>
    </section>
  );
}
