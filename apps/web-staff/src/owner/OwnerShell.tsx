import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  ArchivedMenuItem,
  CreateMenuItemBody,
  MaintenanceCategory,
  OrderingMenu,
  OrderingMenuItem,
} from '@fluvo/schemas';
import type {
  CreateIngredientOutcome,
  CreateItemOutcome,
  IngredientCommandOutcome,
  ItemCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { BackIcon, NoteIcon, OfflineIcon, PlusIcon, SearchIcon, TickIcon } from '../icons';
import { withoutReload } from '../link-click';
import { missingItemCount } from '../menu-incomplete';
import { formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import { ActButton } from './ActButton';
import { ARCHIVE_TOGGLE_KEY, ArchivedPanel, type ArchivedState } from './ArchivedPanel';
import { ArchiveSheet } from './ArchiveSheet';
import {
  ingredientFailureText,
  type BusyIngredient,
  type IngredientChange,
  type IngredientOutcome,
} from './IngredientsSheet';
import { ARCHIVE_ASK_KEY, ItemSheet, type PriceChange } from './ItemSheet';
import { BUSY_WHY, NEXT_CALL, pricesText } from './menu-text';
import { NewItemSheet } from './NewItemSheet';
import './owner.css';

// Seite „Speisekarte“ des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4; Prototyp
// inhaber-speisekarte, FA-12): suchen und filtern, „momentan aus“, Preis je Größe, Zutaten (ADR 0049 Punkt 8), neues
// Gericht, von der Karte nehmen und wiederherstellen. Die Liste ist die Karte der Annahme (`GET /menu`, Regel 9),
// dazu kommt die Pflege-Lesung mit allen Kategorien und dem Abgenommenen. Sie zeigt nur, was der Server hat; jeder
// Betrag kommt vom Server. Es läuft immer nur eine Änderung; sie gilt für sich ab dem Speichern und läuft zu Ende,
// auch wenn das Blatt inzwischen zu ist.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const SAVED_SUFFIX = 'Gilt ab sofort für neue Bestellungen.';
const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
const NO_CATEGORY_WHY = 'Es gibt noch keine Kategorie, in die ein Artikel kommen kann.';
const PAGE_TITLE_KEY = 'page-title';
const NEW_ITEM_KEY = 'new-item';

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

// Wohin der Fokus nach dem nächsten Zeichnen soll. `untilLoad`: Das Ziel entsteht erst mit der nächsten Lesung (ein
// neues Gericht, das Abgenommene); bis dahin bleibt der Wunsch stehen, danach verfällt er.
interface PendingFocus {
  readonly key: string;
  readonly untilLoad: boolean;
}

function allItems(menu: OrderingMenu): readonly OrderingMenuItem[] {
  return menu.categories.flatMap((category) => category.items);
}

function matches(item: OrderingMenuItem, query: string): boolean {
  if (query === '') return true;
  return (
    item.name.toLocaleLowerCase('de-DE').includes(query) ||
    item.item_number?.toLocaleLowerCase('de-DE') === query
  );
}

function focusOwnerKey(root: HTMLElement | null, key: string): boolean {
  const target = root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
  if (target === null || target === undefined) return false;
  target.focus();
  return true;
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
  const [archivedState, setArchivedState] = useState<ArchivedState>({ kind: 'loading' });
  const [categories, setCategories] = useState<readonly MaintenanceCategory[] | null>(null);
  const [archiveShown, setArchiveShown] = useState(false);
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [sheetItemId, setSheetItemId] = useState<string | null>(null);
  // Rückfrage „von der Karte nehmen?“ für das Gericht im Blatt, mit der Meldung eines gescheiterten Versuchs.
  const [archiveAsk, setArchiveAsk] = useState<{ readonly error: string | null } | null>(null);
  const [sheetFocus, setSheetFocus] = useState<string | undefined>(undefined);
  // Ungespeicherte Preiseingaben des offenen Gerichts; sie überleben die Rückfrage, nicht das Schließen.
  const [priceDraft, setPriceDraft] = useState<Readonly<Record<string, string>> | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [busy, setBusy] = useState<BusyIngredient | null>(null);
  // Gericht, für das gerade eine Änderung läuft; `new` beim Anlegen.
  const [itemBusy, setItemBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<Said | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  const pendingFocusRef = useRef<PendingFocus | null>(null);
  const loadSeqRef = useRef(0);
  const maintenanceSeqRef = useRef(0);
  const sheetItemIdRef = useRef<string | null>(null);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });

  const focusSoon = useCallback((key: string, untilLoad = false) => {
    pendingFocusRef.current = { key, untilLoad };
  }, []);

  const blockedReason =
    connection === 'offline' ? OFFLINE_WHY : connection === 'degraded' ? DEGRADED_WHY : null;
  const { backCount } = useOutageChanges(connection);

  useWorkHold(busy !== null || itemBusy !== null || draftOpen || newOpen);

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Die Pflege-Lesung kann für sich scheitern: Die Karte bleibt nutzbar, nur das Abgenommene fehlt. Der neueste Abruf
  // gewinnt.
  const loadMaintenance = useCallback(async () => {
    maintenanceSeqRef.current += 1;
    const seq = maintenanceSeqRef.current;
    const extra = await api.getMaintenance();
    if (seq !== maintenanceSeqRef.current) return;
    if (extra.status === 'session_expired') onSessionExpiredRef.current();
    setCategories((current) => (extra.status === 'ok' ? extra.maintenance.categories : current));
    setArchivedState((current) => {
      if (extra.status === 'ok') return { kind: 'ready', items: extra.maintenance.archived };
      return current.kind === 'ready' ? current : { kind: 'failed' };
    });
  }, [api]);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  const loadMenu = useCallback(async () => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const result = await api.getMenu();
    if (seq !== loadSeqRef.current) return;
    if (result.status === 'ok') {
      // Ein Fokuswunsch, der auf diese Lesung gewartet hat, gilt noch für das nächste Zeichnen, dann verfällt er.
      const pending = pendingFocusRef.current;
      if (pending?.untilLoad === true) pendingFocusRef.current = { ...pending, untilLoad: false };
      setMenuState({ kind: 'ready', menu: result.menu, loadedAt: nowRef.current() });
      // Das Gericht ist inzwischen nicht mehr auf der Karte: Das Blatt hätte nichts mehr zu zeigen.
      const open = sheetItemIdRef.current;
      if (open !== null && !allItems(result.menu).some((item) => item.id === open)) {
        sheetItemIdRef.current = null;
        pendingFocusRef.current = { key: PAGE_TITLE_KEY, untilLoad: false };
        setSheetItemId(null);
        setArchiveAsk(null);
        setPriceDraft(null);
        setDraftOpen(false);
        say('Dieses Gericht steht nicht mehr auf der Karte.');
      }
    } else if (result.status === 'session_expired') {
      onSessionExpiredRef.current();
    } else {
      setMenuState((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    }
  }, [api, say]);

  const load = useCallback(async () => {
    await Promise.all([loadMenu(), loadMaintenance()]);
  }, [loadMenu, loadMaintenance]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void loadMenu();
    void loadMaintenance();
  }, [backCount, loadMenu, loadMaintenance]);

  const sheetOpen = sheetItemId !== null || newOpen;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (pending === null) return;
    if (focusOwnerKey(rootRef.current, pending.key) || !pending.untilLoad) {
      pendingFocusRef.current = null;
    }
  });

  const closeSheet = useCallback(() => {
    const itemId = sheetItemIdRef.current;
    sheetItemIdRef.current = null;
    setSheetItemId(null);
    setArchiveAsk(null);
    setSheetFocus(undefined);
    setPriceDraft(null);
    setDraftOpen(false);
    if (itemId !== null) pendingFocusRef.current = { key: `edit-${itemId}`, untilLoad: false };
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
        say(GONE);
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

  // Eine Änderung am Gericht, im selben Takt wie die der Zutaten. `null`: Es läuft schon eine. Neu geladen wird erst,
  // nachdem der Aufrufer das Ergebnis verbucht hat, damit die Lesung nicht vor ihm ein Blatt schließt.
  const runItem = useCallback(
    async <T extends { readonly status: string }>(
      target: string,
      send: () => Promise<T>,
    ): Promise<T | null> => {
      if (sendingRef.current) return null;
      sendingRef.current = true;
      setItemBusy(target);
      try {
        const outcome = await send();
        if (outcome.status === 'session_expired') onSessionExpiredRef.current();
        return outcome;
      } finally {
        sendingRef.current = false;
        setItemBusy(null);
      }
    },
    [],
  );

  // Meldung einer Ablehnung, die an keinem Blatt stehen kann.
  const sayFailure = (outcome: ItemCommandOutcome) => {
    if (outcome.status === 'session_expired' || outcome.status === 'ok') return;
    say(outcome.status === 'not_found' ? GONE : ingredientFailureText(outcome));
  };

  const toggleAvailability = async (item: OrderingMenuItem) => {
    const available = !item.available;
    const outcome = await runItem(item.id, () => api.setAvailability(item.id, available));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      applyLocally(item.id, (current) => ({ ...current, available }));
      say(
        available
          ? `${item.name} ist wieder bestellbar.`
          : `${item.name} ist momentan aus. Das bleibt so, bis jemand es wieder einschaltet.`,
      );
    } else {
      sayFailure(outcome);
    }
    void load();
  };

  const savePrices = async (
    item: OrderingMenuItem,
    changes: readonly PriceChange[],
  ): Promise<ItemCommandOutcome | null> => {
    if (changes.length === 0) {
      closeSheet();
      say(`${item.name}: Die Preise sind unverändert.`);
      return { status: 'ok', changed: false };
    }
    const outcome = await runItem(item.id, () =>
      api.changePrices(item.id, { variant_prices: [...changes] }),
    );
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      applyLocally(item.id, (current) => ({
        ...current,
        variants: current.variants.map((v) => ({
          ...v,
          price_cents: changes.find((c) => c.variant_id === v.id)?.price_cents ?? v.price_cents,
        })),
      }));
      closeSheet();
      say(`${item.name} gespeichert. ${NEXT_CALL}`);
    } else if (outcome.status === 'not_found') {
      closeSheet();
      focusSoon(PAGE_TITLE_KEY);
      say(GONE);
    }
    void load();
    return outcome;
  };

  const confirmArchive = async (item: OrderingMenuItem) => {
    const outcome = await runItem(item.id, () => api.archiveItem(item.id));
    if (outcome === null) return;
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      sheetItemIdRef.current = null;
      setSheetItemId(null);
      setArchiveAsk(null);
      setSheetFocus(undefined);
      setPriceDraft(null);
      setDraftOpen(false);
      if (outcome.status === 'ok') {
        setArchiveShown(true);
        focusSoon(ARCHIVE_TOGGLE_KEY, true);
        say(`${item.name} ist von der Karte. Wiederherstellen geht unten.`);
      } else {
        focusSoon(PAGE_TITLE_KEY);
        say(GONE);
      }
    } else if (outcome.status !== 'session_expired') {
      setArchiveAsk({ error: ingredientFailureText(outcome) });
    }
    void load();
  };

  const restore = async (item: ArchivedMenuItem) => {
    const outcome = await runItem(item.id, () => api.restoreItem(item.id));
    if (outcome === null) return;
    if (outcome.status === 'ok') {
      setArchivedState((current) =>
        current.kind === 'ready'
          ? { ...current, items: current.items.filter((i) => i.id !== item.id) }
          : current,
      );
      focusSoon(ARCHIVE_TOGGLE_KEY);
      say(`${item.name} ist wieder auf der Karte, mit den alten Preisen.`);
    } else {
      sayFailure(outcome);
    }
    void load();
  };

  const createItem = async (body: CreateMenuItemBody): Promise<CreateItemOutcome | null> => {
    const outcome = await runItem('new', () => api.createItem(body));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      setNewOpen(false);
      // Das neue Gericht soll zu sehen sein: seine Kategorie, keine Suche davor.
      setCategoryId(body.category_id);
      setQuery('');
      focusSoon(`edit-${outcome.itemId}`, true);
      say(`${body.name} angelegt. ${NEXT_CALL}`);
    }
    void load();
    return outcome;
  };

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
  const changeWhy = blockedReason ?? (busy !== null || itemBusy !== null ? BUSY_WHY : null);
  const newCategories: readonly MaintenanceCategory[] =
    categories ?? (menu === null ? [] : menu.categories.map(({ id, name }) => ({ id, name })));
  const newWhy = blockedReason ?? (newCategories.length === 0 ? NO_CATEGORY_WHY : null);
  const newItemButton = (
    <ActButton
      label="Neuer Artikel"
      kind="primary"
      icon={<PlusIcon />}
      popup
      why={newWhy}
      focusKey={NEW_ITEM_KEY}
      counts={() => true}
      onBlocked={say}
      onPress={() => setNewOpen(true)}
    />
  );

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
          <>
            <section className="panel" aria-labelledby={`${searchId}-empty`}>
              <h2 id={`${searchId}-empty`}>Noch keine Artikel</h2>
            </section>
            <div>{newItemButton}</div>
          </>
        ) : null}
        {menu !== null && !empty ? (
          <>
            <section className="panel" aria-label="Suchen und filtern">
              <div className="panel__head">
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
                {newItemButton}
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
                            <span className="item__sub">{pricesText(item.variants)}</span>
                          </span>
                          <div className="item__acts">
                            <ActButton
                              label={item.available ? 'Momentan aus' : 'Wieder an'}
                              srLabel={item.name}
                              why={changeWhy}
                              focusKey={`toggle-${item.id}`}
                              counts={() => true}
                              onBlocked={say}
                              onPress={() => void toggleAvailability(item)}
                            />
                            <button
                              type="button"
                              className="btn"
                              aria-haspopup="dialog"
                              data-focus-key={`edit-${item.id}`}
                              onClick={() => {
                                sheetItemIdRef.current = item.id;
                                setSheetFocus(undefined);
                                setPriceDraft(null);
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
        {menu === null ? null : (
          <ArchivedPanel
            state={archivedState}
            shown={archiveShown}
            timezone={timezone}
            why={changeWhy}
            onToggle={() => setArchiveShown((shown) => !shown)}
            onRestore={(item) => void restore(item)}
            onBlocked={say}
          />
        )}
      </main>
      {sheetItem === null ? null : archiveAsk !== null ? (
        <ArchiveSheet
          name={sheetItem.name}
          why={changeWhy}
          error={archiveAsk.error}
          said={toast}
          onConfirm={() => void confirmArchive(sheetItem)}
          onBack={() => {
            setArchiveAsk(null);
            setSheetFocus(ARCHIVE_ASK_KEY);
          }}
          onBlocked={say}
        />
      ) : (
        <ItemSheet
          key={sheetItem.id}
          item={sheetItem}
          categoryName={sheetCategory?.name ?? null}
          blockedReason={blockedReason}
          busy={busy?.itemId === sheetItem.id ? busy : null}
          anyBusy={busy !== null || itemBusy !== null}
          saving={itemBusy === sheetItem.id}
          said={toast}
          onChange={runChange}
          onBlocked={say}
          onClose={closeSheet}
          onDraftChange={setDraftOpen}
          onSavePrices={(changes) => savePrices(sheetItem, changes)}
          onAskArchive={() => setArchiveAsk({ error: null })}
          draftTexts={priceDraft}
          onDraftTexts={setPriceDraft}
          {...(sheetFocus === undefined ? {} : { initialFocusKey: sheetFocus })}
        />
      )}
      {newOpen ? (
        <NewItemSheet
          categories={newCategories}
          why={blockedReason}
          saving={itemBusy === 'new'}
          said={toast}
          onCreate={createItem}
          onClose={() => {
            setNewOpen(false);
            focusSoon(NEW_ITEM_KEY);
          }}
          onBlocked={say}
        />
      ) : null}
      {/* Außerhalb des Dialogs spricht sie nur, solange keiner offen ist: `aria-modal` schirmt sie sonst ab. */}
      <p className="visually-hidden" role="status">
        {sheetOpen ? '' : liveText}
      </p>
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </div>
  );
}
