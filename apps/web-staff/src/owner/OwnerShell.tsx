import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { OrderingMenu, OrderingMenuItem } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type {
  CreateIngredientOutcome,
  IngredientCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { BackIcon, NoteIcon, OfflineIcon, SearchIcon, TickIcon } from '../icons';
import { withoutReload } from '../link-click';
import { missingItemCount } from '../menu-incomplete';
import { formatCents, formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import {
  ingredientFailureText,
  IngredientsSheet,
  type BusyIngredient,
  type IngredientChange,
  type IngredientOutcome,
} from './IngredientsSheet';
import './owner.css';

// Inhaberbereich, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4). Erste echte Seite: die
// Speisekarte (Prototyp inhaber-speisekarte), von der heute nur die Zutatenpflege je Gericht gebaut ist
// (ADR 0049 Punkt 8). Sie zeigt nur, was der Server hat; jeder Betrag kommt aus der Karte. Eine Änderung gilt für
// sich ab dem Speichern und läuft zu Ende, auch wenn das Blatt inzwischen zu ist.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const SAVED_SUFFIX = 'Gilt ab sofort für neue Bestellungen.';
const PAGE_TITLE_KEY = 'page-title';

export interface OwnerShellProps {
  readonly api: OwnerMenuApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Uhr für „Stand von“; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf und Hinweise des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
  // Gesetzt: oben steht der Weg zurück zur Übersicht des Bereichs.
  readonly onShowOverview?: () => void;
}

type MenuState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly menu: OrderingMenu; readonly loadedAt: Date };

interface Said {
  readonly id: number;
  readonly text: string;
}

function allItems(menu: OrderingMenu): readonly OrderingMenuItem[] {
  return menu.categories.flatMap((category) => category.items);
}

// Interner Name der einzigen Größe eines Artikels ohne Größen (Kern, `resolveItemVariants`).
const STANDARD_VARIANT_NAME = 'Standard';

function pricesOf(item: OrderingMenuItem): string {
  const only = item.variants.length === 1 ? item.variants[0] : undefined;
  if (only !== undefined && only.name === STANDARD_VARIANT_NAME) {
    return formatCents(only.price_cents);
  }
  return item.variants.map((v) => `${v.name} ${formatCents(v.price_cents)}`).join(' · ');
}

function matches(item: OrderingMenuItem, query: string): boolean {
  if (query === '') return true;
  return (
    item.name.toLocaleLowerCase('de-DE').includes(query) ||
    item.item_number?.toLocaleLowerCase('de-DE') === query
  );
}

function focusOwnerKey(root: HTMLElement | null, key: string): void {
  root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}

export function OwnerShell({
  api,
  connection,
  timezone,
  now = () => new Date(),
  onSessionExpired,
  onSheetChange,
  onShowOverview,
}: OwnerShellProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const [menuState, setMenuState] = useState<MenuState>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [sheetItemId, setSheetItemId] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyIngredient | null>(null);
  const [toast, setToast] = useState<Said | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  // Wohin der Fokus nach dem nächsten Zeichnen soll: Das Ziel entsteht oft erst dabei.
  const pendingFocusRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const sheetItemIdRef = useRef<string | null>(null);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });

  const blockedReason =
    connection === 'offline' ? OFFLINE_WHY : connection === 'degraded' ? DEGRADED_WHY : null;
  const { backCount } = useOutageChanges(connection);

  useWorkHold(busy !== null || draftOpen);

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const load = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const result: GetMenuResult = await api.getMenu();
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      setMenuState({ kind: 'ready', menu: result.menu, loadedAt: nowRef.current() });
      // Das Gericht ist inzwischen nicht mehr auf der Karte: Das Blatt hätte nichts mehr zu zeigen.
      const open = sheetItemIdRef.current;
      if (open !== null && !allItems(result.menu).some((item) => item.id === open)) {
        sheetItemIdRef.current = null;
        pendingFocusRef.current = PAGE_TITLE_KEY;
        setSheetItemId(null);
        setDraftOpen(false);
        say('Dieses Gericht steht nicht mehr auf der Karte.');
      }
    } else if (result.status === 'session_expired') {
      onSessionExpiredRef.current();
    } else {
      setMenuState((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    }
  }, [api, say]);

  useEffect(() => {
    headingRef.current?.focus();
    void load();
  }, [load]);

  // Bei jeder Rückkehr nach online neu laden: Der Stand kann veraltet sein.
  const seenBackCount = useRef(backCount);
  useEffect(() => {
    if (seenBackCount.current === backCount) return;
    seenBackCount.current = backCount;
    void load();
  }, [backCount, load]);

  const sheetOpen = sheetItemId !== null;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    focusOwnerKey(rootRef.current, key);
  });

  const closeSheet = useCallback(() => {
    const itemId = sheetItemIdRef.current;
    sheetItemIdRef.current = null;
    setSheetItemId(null);
    setDraftOpen(false);
    if (itemId !== null) pendingFocusRef.current = `edit-${itemId}`;
  }, []);

  const menu = menuState.kind === 'ready' ? menuState.menu : null;
  const sheetItem =
    menu === null || sheetItemId === null
      ? null
      : (allItems(menu).find((item) => item.id === sheetItemId) ?? null);
  const sheetCategory =
    menu === null || sheetItemId === null
      ? null
      : (menu.categories.find((c) => c.items.some((item) => item.id === sheetItemId)) ?? null);

  const applyLocally = useCallback(
    (itemId: string, change: (item: OrderingMenuItem) => OrderingMenuItem) => {
      setMenuState((current) =>
        current.kind !== 'ready'
          ? current
          : {
              ...current,
              menu: {
                ...current.menu,
                categories: current.menu.categories.map((category) => ({
                  ...category,
                  items: category.items.map((item) => (item.id === itemId ? change(item) : item)),
                })),
              },
            },
      );
    },
    [],
  );

  // Eine Änderung zur Zeit. `null`: Es läuft schon eine, dieser Tipp zählt nicht.
  const runChange = useCallback(
    async (change: IngredientChange): Promise<IngredientOutcome | null> => {
      if (sendingRef.current) return null;
      sendingRef.current = true;
      setBusy(change.busy);
      let outcome: CreateIngredientOutcome | IngredientCommandOutcome;
      try {
        switch (change.kind) {
          case 'create':
            outcome = await api.createIngredient(change.itemId, change.body);
            break;
          case 'update':
            outcome = await api.updateIngredient(change.ingredientId, change.body);
            break;
          case 'archive':
            outcome = await api.archiveIngredient(change.ingredientId);
            break;
        }
      } finally {
        sendingRef.current = false;
        setBusy(null);
      }
      if (outcome.status === 'session_expired') {
        onSessionExpiredRef.current();
        return outcome;
      }
      if (outcome.status === 'ok') {
        if (change.kind === 'create' && 'ingredientId' in outcome) {
          const added = {
            id: outcome.ingredientId,
            name: change.body.name,
            credit_cents: change.body.credit_cents,
          };
          applyLocally(change.itemId, (item) => ({
            ...item,
            ingredients: [...item.ingredients, added],
          }));
          say(`${added.name} angelegt. ${SAVED_SUFFIX}`);
        } else if (change.kind === 'update') {
          applyLocally(change.itemId, (item) => ({
            ...item,
            ingredients: item.ingredients.map((i) =>
              i.id === change.ingredientId
                ? {
                    ...i,
                    name: change.body.name ?? i.name,
                    credit_cents: change.body.credit_cents ?? i.credit_cents,
                  }
                : i,
            ),
          }));
          say(`${change.busy.name} gespeichert. ${SAVED_SUFFIX}`);
        } else if (change.kind === 'archive') {
          applyLocally(change.itemId, (item) => ({
            ...item,
            ingredients: item.ingredients.filter((i) => i.id !== change.ingredientId),
          }));
          say(`${change.busy.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`);
        }
      } else if (outcome.status === 'not_found') {
        say('Das gibt es nicht mehr. Die Liste ist neu geladen.');
      } else if (sheetItemIdRef.current !== change.itemId) {
        // Das Blatt ist zu, die Meldung am Formular sähe niemand.
        say(ingredientFailureText(outcome));
      }
      // Auch nach einem unklaren Ausgang: Der Stand des Servers zeigt, ob es angekommen ist.
      void load();
      return outcome;
    },
    [api, applyLocally, load, say],
  );

  const queryText = query.trim().toLocaleLowerCase('de-DE');
  const visibleCategories =
    menu === null
      ? []
      : menu.categories
          .filter((category) => categoryId === null || category.id === categoryId)
          .map((category) => ({
            category,
            items: category.items.filter((item) => matches(item, queryText)),
          }))
          .filter(({ items }) => items.length > 0);
  const items = menu === null ? [] : allItems(menu);
  const offCount = items.filter((item) => !item.available).length;
  const missing = menu === null ? 0 : missingItemCount(menu);
  const empty = menu !== null && items.length === 0;
  const liveText = toast?.text ?? '';

  return (
    <div className="owner-page" ref={rootRef}>
      <main className="page" inert={sheetOpen}>
        <div className="page__title">
          {onShowOverview === undefined ? null : (
            <a
              className="btn page__back"
              href={pathForOwnerView('overview')}
              onClick={withoutReload(onShowOverview)}
            >
              <BackIcon />
              Übersicht
            </a>
          )}
          <h1 ref={headingRef} tabIndex={-1} data-focus-key={PAGE_TITLE_KEY}>
            Speisekarte
          </h1>
          {menu === null || empty ? null : (
            <p className="page__sub">
              {items.length} Artikel{offCount > 0 ? ` · ${offCount} momentan aus` : ''}
            </p>
          )}
        </div>
        {isOffline(connection) && menuState.kind === 'ready' ? (
          <div className="note note--error" role="status">
            <OfflineIcon />
            <div>
              <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
              <span>
                Angezeigt ist der Stand von{' '}
                {formatClock(menuState.loadedAt.toISOString(), timezone)}.{' '}
                {connection === 'offline'
                  ? 'Ändern geht erst wieder mit Verbindung.'
                  : 'Ändern geht erst wieder, wenn der Server antwortet.'}
              </span>
            </div>
          </div>
        ) : null}
        {menuState.kind === 'loading' ? (
          <section className="panel">
            <p className="panel__hint" role="status">
              Einen Moment…
            </p>
          </section>
        ) : null}
        {menuState.kind === 'failed' ? (
          isOffline(connection) ? (
            <div className="note note--error" role="status">
              <NoteIcon />
              <div>
                <span>
                  Die Karte lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.
                </span>
              </div>
            </div>
          ) : (
            <section className="panel">
              <p role="status">Die Karte lädt gerade nicht.</p>
              <div>
                <button type="button" className="btn btn--primary" onClick={() => void load()}>
                  Erneut versuchen
                </button>
              </div>
            </section>
          )
        ) : null}
        {empty ? (
          <section className="panel" aria-labelledby={`${searchId}-empty`}>
            <h2 id={`${searchId}-empty`}>Noch keine Artikel</h2>
          </section>
        ) : null}
        {menu !== null && !empty ? (
          <>
            <section className="panel" aria-label="Suchen und filtern">
              <div className="search card-search">
                <div className="search__box">
                  <SearchIcon />
                  <input
                    className="search__input"
                    type="search"
                    aria-label="Artikel suchen"
                    placeholder="Name oder Nummer"
                    autoComplete="off"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              </div>
              <div className="chips" role="group" aria-label="Kategorie">
                {[{ id: null, name: 'Alle' }, ...menu.categories].map((category) => {
                  const on = categoryId === category.id;
                  return (
                    <button
                      key={category.id ?? 'all'}
                      type="button"
                      className="btn"
                      aria-pressed={on}
                      onClick={() => setCategoryId(category.id)}
                    >
                      {on ? <TickIcon /> : null}
                      {category.name}
                    </button>
                  );
                })}
              </div>
              {missing === 0 ? null : (
                <p className="panel__hint">
                  {missing === 1 ? '1 Artikel fehlt' : `${missing} Artikel fehlen`} wegen
                  unvollständiger Pflege der Karte.
                </p>
              )}
            </section>
            {visibleCategories.length === 0 ? (
              <section className="panel">
                <p className="panel__hint" role="status">
                  Nichts gefunden.
                </p>
              </section>
            ) : (
              <div className="page__lanes">
                {visibleCategories.map(({ category, items: shown }) => (
                  <section
                    key={category.id}
                    className="lane"
                    aria-labelledby={`${searchId}-${category.id}`}
                  >
                    <div className="lane__head">
                      <h2 id={`${searchId}-${category.id}`}>{category.name}</h2>
                      <span className="lane__count">{shown.length}</span>
                    </div>
                    <ul className="items">
                      {shown.map((item) => (
                        <li key={item.id} className={item.available ? 'item' : 'item item--off'}>
                          <span className="item__no">{item.item_number ?? '–'}</span>
                          <span className="item__name">
                            {item.name}
                            {item.available ? null : (
                              <span className="item__state">momentan aus</span>
                            )}
                            <span className="item__sub">{pricesOf(item)}</span>
                          </span>
                          <div className="item__acts">
                            <button
                              type="button"
                              className="btn"
                              aria-haspopup="dialog"
                              data-focus-key={`edit-${item.id}`}
                              onClick={() => {
                                sheetItemIdRef.current = item.id;
                                setSheetItemId(item.id);
                              }}
                            >
                              Bearbeiten<span className="visually-hidden">: {item.name}</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        ) : null}
      </main>
      {sheetItem === null ? null : (
        <IngredientsSheet
          key={sheetItem.id}
          item={sheetItem}
          categoryName={sheetCategory?.name ?? null}
          blockedReason={blockedReason}
          busy={busy?.itemId === sheetItem.id ? busy : null}
          anyBusy={busy !== null}
          said={toast}
          onChange={runChange}
          onBlocked={say}
          onClose={closeSheet}
          onDraftChange={setDraftOpen}
        />
      )}
      {/* Außerhalb des Dialogs spricht sie nur, solange keiner offen ist: `aria-modal` schirmt sie sonst ab. */}
      <p className="visually-hidden" role="status">
        {sheetItem === null ? liveText : ''}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </div>
  );
}
