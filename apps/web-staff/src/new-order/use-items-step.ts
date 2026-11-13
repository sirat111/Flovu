import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { NewOrderApi } from '../api/new-order';
import type { MenuState } from './MenuPanel';
import { NO_ENTRIES, NO_ITEMS, entriesByVariant, itemsById } from './menu-entries';
import { isLocked, withKnownChoices, type OrderDraft } from './order-draft';
import { revealInOwnArea } from './reveal-line';
import { useSearchAnnouncement, type SetSaid } from './use-draft-announcements';
import { useMenuSearch, type MenuSearchState } from './use-menu-search';

// Zustand und Effekte des Schritts „Artikel“ der Seite „Neue Bestellung“ (Suche, Kategorie, gesperrter
// Artikel, Karte nach ID). Jeder Hook mit Effekt ist ein eigener, weil seine Stelle unter den Effekten
// der Seite das Verhalten trägt: die Seite ruft ihn genau dort auf, wo der Effekt laufen muss.

type ReadySearch = Extract<MenuSearchState, { readonly kind: 'ready' }>;

// Zustand des Schritts „Artikel“: Begriff und Suche, gewählte Kategorie, gesperrter Artikel und was nach
// dem nächsten Zeichnen in Sicht kommt.
export function useItemsStepState(
  api: NewOrderApi,
  offline: boolean,
  onSessionExpired: () => void,
  searchDelayMs: number | undefined,
) {
  // Suche: der Begriff lebt nur hier (nicht gemerkt, nie im Browser-Speicher).
  const [query, setQuery] = useState('');
  // Offline fragt die Suche nicht; der Begriff bleibt im Feld.
  const search = useMenuSearch(api, offline ? '' : query, onSessionExpired, searchDelayMs);
  const resultsRef = useRef<HTMLDivElement>(null);
  const [chosenCategoryId, setChosenCategoryId] = useState<string | null>(null);
  // Zuletzt angetippter Artikel „momentan aus“: unter seiner Zeile steht der Grund.
  const [blockedItemId, setBlockedItemId] = useState<string | null>(null);
  // Zuletzt hinzugefügte oder erhöhte Position: nach dem Zeichnen im Zettel sichtbar machen.
  const revealLineRef = useRef<string | null>(null);
  // Ein Artikel „momentan aus“ wurde angetippt: seinen Hinweis nach dem Zeichnen in der Liste zeigen.
  const revealBlockedRef = useRef(false);
  return {
    offline,
    query,
    setQuery,
    search,
    resultsRef,
    chosenCategoryId,
    setChosenCategoryId,
    blockedItemId,
    setBlockedItemId,
    revealLineRef,
    revealBlockedRef,
  };
}

export type ItemsStepState = ReturnType<typeof useItemsStepState>;

// Was nach dem nächsten Zeichnen in Sicht kommt: die zuletzt hinzugefügte oder erhöhte Position und der
// Hinweis unter einem angetippten Artikel „momentan aus“.
export function useRevealAfterRender(
  rootRef: RefObject<HTMLDivElement | null>,
  { revealLineRef, revealBlockedRef }: ItemsStepState,
): void {
  // Nach jedem Zeichnen: steht die zuletzt hinzugefügte Position schon im Zettel, rollt nur der
  // Positionsbereich zu ihr (bei voller Liste stünde sie sonst unsichtbar unten). Ohne eigenen
  // Scrollbereich (hochkant, schmal) bewegt sich nichts. Ebenso der Hinweis unter einem angetippten
  // Artikel „momentan aus“: an der letzten sichtbaren Zeile entstünde er sonst unter dem Rand der Liste.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const lineId = revealLineRef.current;
    // Je Hinzufügen nur ein Versuch: fehlt die Zeile, soll ein späteres Zeichnen nicht ungefragt rollen.
    revealLineRef.current = null;
    if (lineId !== null) {
      const ticket = root.querySelector('.ticket');
      const row = ticket
        ?.querySelector(`[data-line-id="${CSS.escape(lineId)}"]`)
        ?.closest('.cart__line');
      if (ticket !== null && row !== null && row !== undefined) revealInOwnArea(row, ticket);
    }
    if (!revealBlockedRef.current) return;
    revealBlockedRef.current = false;
    const blockedRow = root.querySelector('.items .item__blocked')?.closest('.item');
    const list = blockedRow?.closest('.items');
    if (blockedRow !== null && blockedRow !== undefined && list !== null && list !== undefined) {
      revealInOwnArea(blockedRow, list);
    }
  });
}

// Die geladene Karte nach Größe und nach Artikel; nach jedem Laden fällt eine Wahl weg, deren Option oder
// Gruppe es nicht mehr gibt.
export function useMenuEntries(
  menuState: MenuState,
  draft: OrderDraft,
  onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean,
) {
  const entries = useMemo(
    () => (menuState.kind === 'ready' ? entriesByVariant(menuState.menu) : NO_ENTRIES),
    [menuState],
  );
  const menuItems = useMemo(
    () => (menuState.kind === 'ready' ? itemsById(menuState.menu) : NO_ITEMS),
    [menuState],
  );
  // Nach jedem Laden der Karte: eine Wahl, deren Option oder Gruppe es nicht mehr gibt, fällt weg (ADR 0055).
  useEffect(() => {
    if (entries === NO_ENTRIES || isLocked(draft)) return;
    const next = withKnownChoices(draft, (line) =>
      entries
        .get(line.variantId)
        ?.item.choice_groups.flatMap((group) => group.choices.map((choice) => choice.id)),
    );
    if (next !== draft) onDraftChange(draft, next);
  }, [entries, draft, onDraftChange]);
  return { entries, menuItems };
}

// Ansage zum Stand der Suche und die letzte Antwort zu ihrem eigenen Begriff: sie bleibt stehen,
// solange eine neue Suche läuft (abgeleiteter Zustand, nachgeführt beim Zeichnen).
export function useSearchAnswer({ search, query, offline }: ItemsStepState, setSaid: SetSaid) {
  const searchState = search.state;
  const forgetSearchSaid = useSearchAnnouncement(searchState, query.trim(), offline, setSaid);
  const [lastReady, setLastReady] = useState<ReadySearch | null>(null);
  if (searchState.kind === 'ready' && searchState !== lastReady) setLastReady(searchState);
  if (searchState.kind === 'idle' && lastReady !== null) setLastReady(null);
  return { forgetSearchSaid, lastReady };
}

export type SearchAnswer = ReturnType<typeof useSearchAnswer>;
