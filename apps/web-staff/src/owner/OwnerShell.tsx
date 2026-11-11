import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  ArchivedMenuItem,
  CreateCategorySizeBody,
  CreateMenuCategoryBody,
  CreateMenuItemBody,
  MaintenanceCategory,
  MaintenanceSize,
  MaintenanceItem,
  OrderingMenu,
  OrderingMenuItem,
} from '@fluvo/schemas';
import type {
  CategoryCommandOutcome,
  CreateCategoryOutcome,
  CreateSizeOutcome,
  SizeCommandOutcome,
  CreateIngredientOutcome,
  CreateItemOutcome,
  IngredientCommandOutcome,
  ItemCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import {
  BackIcon,
  ListIcon,
  NoteIcon,
  OfflineIcon,
  PlusIcon,
  SearchIcon,
  TickIcon,
} from '../icons';
import { withoutReload } from '../link-click';
import { missingItemCount } from '../menu-incomplete';
import { formatClock } from '../orders/format';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import { ActButton } from './ActButton';
import { ARCHIVE_TOGGLE_KEY, ArchivedPanel, type ArchivedState } from './ArchivedPanel';
import { ArchiveSheet } from './ArchiveSheet';
import { CategoriesSheet, categoryFailureText, SizesSheet } from './CategoriesSheet';
import {
  choiceFailureText,
  choiceSavedText,
  removedAfterAll,
  SAVED_WITHOUT_RELOAD,
  type ChoiceChange,
  type ChoiceOutcome,
  type ChoiceResult,
  type ChoiceSource,
} from './ChoicesSection';
import { extraFailureText, type ExtraChange, type ExtraOutcome } from './ExtrasSection';
import {
  ingredientFailureText,
  type BusyIngredient,
  type IngredientChange,
  type IngredientOutcome,
} from './IngredientsSheet';
import {
  ARCHIVE_ASK_KEY,
  ItemSheet,
  LAST_PRICE,
  SAVE_KEY,
  type ItemDraft,
  type ItemPlan,
  type SaveFailure,
} from './ItemSheet';
import { WITHOUT_ALLERGENS } from './legal-text';
import { LegalSheet } from './LegalSheet';
import { BUSY_WHY, NEXT_CALL, pricesText } from './menu-text';
import { NewItemSheet } from './NewItemSheet';
import './owner.css';

// Seite „Speisekarte“ des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4; Prototyp
// inhaber-speisekarte, FA-12): suchen und filtern, „momentan aus“, Preis je Größe, Name, Nummer und Kategorie, Extras
// mit Aufpreis je Größe, Zutaten (ADR 0049 Punkt 8), Allergene und Steuersatz nur nach der Warnung, neues Gericht, von der Karte nehmen und
// wiederherstellen, Kategorien anlegen, umbenennen, verschieben und leer entfernen. Die Liste ist die Karte der Annahme (`GET /menu`, Regel 9), dazu kommt die Pflege-Lesung mit allen
// Kategorien, dem Abgenommenen und Allergenen und Steuersatz der Gerichte (nur hier, nie in der Annahme, Q17). Sie zeigt nur, was der Server hat; jeder
// Betrag kommt vom Server. Es läuft immer nur eine Änderung; sie gilt für sich ab dem Speichern und läuft zu Ende,
// auch wenn das Blatt inzwischen zu ist.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const SAVED_SUFFIX = 'Gilt ab sofort für neue Bestellungen.';
const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
const SIZE_GONE =
  'Diese Größe oder ein Extra gibt es nicht mehr. Die Preise sind neu geladen, bitte prüfen.';
const NO_CATEGORY_WHY =
  'Es gibt noch keine Kategorie, in die ein Artikel kommen kann. Erst unter „Kategorien“ eine anlegen.';
const PAGE_TITLE_KEY = 'page-title';
const NEW_ITEM_KEY = 'new-item';
const CATEGORIES_KEY = 'categories';

interface SizesOf {
  readonly id: string;
  readonly name: string;
}
const STALE =
  'Allergene oder Steuersatz hat inzwischen jemand geändert. Bitte prüfen und noch einmal speichern.';

type PlanStep = 'details' | 'prices' | 'added' | 'extras' | 'removed' | 'legal';
const STEPS: readonly PlanStep[] = ['details', 'prices', 'added', 'extras', 'removed', 'legal'];

interface PlanOutcome {
  readonly status: ItemCommandOutcome['status'];
  // `null`: alles angekommen.
  readonly failedAt: PlanStep | null;
  readonly outcome: ItemCommandOutcome;
}

// `backToItem`: Die Ablehnung gehört ans Blatt des Gerichts (Nummer vergeben, Stand inzwischen geändert), nicht an die
// Warnung.
interface PlanFailure extends SaveFailure {
  readonly backToItem: boolean;
}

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

// Andere Gerichte auf der Karte mit Wahlgruppen, von denen „Übernehmen von“ kopieren kann (ADR 0055).
function choiceSourcesFor(menu: OrderingMenu | null, itemId: string): readonly ChoiceSource[] {
  if (menu === null) return [];
  return allItems(menu)
    .filter((item) => item.id !== itemId && item.choice_groups.length > 0)
    .map((item) => ({ id: item.id, name: item.name, groups: item.choice_groups }));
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
  // Ungespeicherte Eingaben des offenen Gerichts; sie überleben die Rückfragen, nicht das Schließen.
  const [itemDraft, setItemDraft] = useState<ItemDraft | null>(null);
  // Warnung „Rechtliche Angaben ändern?“ mit dem, was danach geschickt wird, und der Meldung eines Versuchs.
  const [legalAsk, setLegalAsk] = useState<{
    readonly plan: ItemPlan;
    readonly error: string | null;
  } | null>(null);
  // Ablehnung aus der Warnung heraus, die das Blatt des Gerichts beim Öffnen zeigt.
  const [sheetFailure, setSheetFailure] = useState<SaveFailure | null>(null);
  // Allergene und Steuersatz je Gericht aus der Pflege-Lesung; `null`: (noch) nicht geladen.
  const [facts, setFacts] = useState<ReadonlyMap<string, MaintenanceItem> | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  // Blatt „Größen“ einer Kategorie (ADR 0054); ersetzt das Blatt „Kategorien“, „Zurück“ führt dorthin zurück. Der Name
  // trägt das Blatt, solange die Pflege-Lesung fehlt, und die Ansage, wenn die Kategorie verschwindet.
  const [sizesOf, setSizesOf] = useState<SizesOf | null>(null);
  // Gilt sofort beim Schließen, wie beim Blatt „Kategorien“; die Pflege-Lesung prüft daran, ob die Kategorie noch da ist.
  const sizesOfRef = useRef<SizesOf | null>(null);
  // Eine Pflege-Lesung läuft; danach steht fest, ob Größen fehlen.
  const [maintenanceLoading, setMaintenanceLoading] = useState(true);
  // Nach „Zurück“ aus den Größen: Fokus auf ihren Knopf im Blatt „Kategorien“.
  const [categoriesFocus, setCategoriesFocus] = useState<string | undefined>(undefined);
  // Gilt sofort beim Schließen: Eine Ablehnung, die danach ankommt, sähe am Blatt niemand.
  const categoriesOpenRef = useRef(false);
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

  useWorkHold(
    busy !== null ||
      itemBusy !== null ||
      draftOpen ||
      newOpen ||
      categoriesOpen ||
      sizesOf !== null ||
      legalAsk !== null,
  );

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  // Die Pflege-Lesung kann für sich scheitern: Die Karte bleibt nutzbar, nur das Abgenommene fehlt. Der neueste Abruf
  // gewinnt.
  // `true`: Diese Lesung ist angekommen.
  const loadMaintenance = useCallback(async (): Promise<boolean> => {
    maintenanceSeqRef.current += 1;
    const seq = maintenanceSeqRef.current;
    const extra = await api.getMaintenance();
    if (seq !== maintenanceSeqRef.current) return extra.status === 'ok';
    if (extra.status === 'session_expired') onSessionExpiredRef.current();
    setMaintenanceLoading(false);
    setCategories((current) => (extra.status === 'ok' ? extra.maintenance.categories : current));
    // Die Kategorie des offenen Größen-Blatts gibt es nicht mehr: Das Blatt hätte nichts mehr zu zeigen.
    const shown = sizesOfRef.current;
    if (
      extra.status === 'ok' &&
      shown !== null &&
      !extra.maintenance.categories.some((c) => c.id === shown.id)
    ) {
      sizesOfRef.current = null;
      categoriesOpenRef.current = false;
      pendingFocusRef.current = { key: CATEGORIES_KEY, untilLoad: false };
      setSizesOf(null);
      setCategoriesFocus(undefined);
      say(`${shown.name} gibt es nicht mehr.`);
    }
    setFacts((current) =>
      extra.status === 'ok'
        ? new Map(extra.maintenance.items.map((item) => [item.id, item]))
        : current,
    );
    setArchivedState((current) => {
      if (extra.status === 'ok') return { kind: 'ready', items: extra.maintenance.archived };
      return current.kind === 'ready' ? current : { kind: 'failed' };
    });
    return extra.status === 'ok';
  }, [api, say]);

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  // Die gelesene Karte; `null`: Sie kam nicht. Hat eine neuere Lesung übernommen, gilt deren Karte: Sie ist mindestens
  // so neu wie diese.
  const latestMenuLoadRef = useRef<Promise<OrderingMenu | null> | null>(null);
  const loadMenu = useCallback((): Promise<OrderingMenu | null> => {
    const run = readMenu();
    latestMenuLoadRef.current = run;
    return run;
    async function readMenu(): Promise<OrderingMenu | null> {
      loadSeqRef.current += 1;
      const seq = loadSeqRef.current;
      const result = await api.getMenu();
      if (seq !== loadSeqRef.current) {
        const newer = latestMenuLoadRef.current;
        return newer === null || newer === run ? null : newer;
      }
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
          setLegalAsk(null);
          setItemDraft(null);
          setDraftOpen(false);
          say('Dieses Gericht steht nicht mehr auf der Karte.');
        }
        return result.menu;
      }
      if (result.status === 'session_expired') {
        onSessionExpiredRef.current();
      } else {
        setMenuState((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
      }
      return null;
    }
  }, [api, say]);

  const load = useCallback(async () => {
    await Promise.all([loadMenu(), loadMaintenance()]);
  }, [loadMenu, loadMaintenance]);

  // Erneut fragen, weil ein Blatt die Lesung braucht: Bis sie ankommt, zeigt es „lädt“ statt eines Fehlers.
  const reloadMaintenance = (): Promise<boolean> => {
    setMaintenanceLoading(true);
    return loadMaintenance();
  };

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void loadMenu();
    void loadMaintenance();
  }, [backCount, loadMenu, loadMaintenance]);

  const sheetOpen = sheetItemId !== null || newOpen || categoriesOpen || sizesOf !== null;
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
    setLegalAsk(null);
    setSheetFailure(null);
    setSheetFocus(undefined);
    setItemDraft(null);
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

  // Schickt, was `Speichern` geplant hat, der Reihe nach: Name/Nummer/Kategorie, Preise, Aufpreise der Extras,
  // Allergene und Steuersatz. Die erste Ablehnung hält an; was davor ankam, gilt. Wiederholen ist ungefährlich:
  // Angekommenes meldet `changed: false`. Die Aufpreise eines Extras zählen als ein Schritt; scheitert ein späteres
  // Extra, zeigt die neue Lesung, was davor ankam.
  const sendPlan = async (item: OrderingMenuItem, plan: ItemPlan): Promise<PlanFailure | null> => {
    const { details, prices, added, removed, extras, legal } = plan;
    const result = await runItem(item.id, async (): Promise<PlanOutcome> => {
      const sends: [PlanStep, () => Promise<ItemCommandOutcome>][] = [];
      if (details !== null) sends.push(['details', () => api.changeDetails(item.id, details)]);
      if (prices.length > 0) {
        sends.push(['prices', () => api.changePrices(item.id, { variant_prices: [...prices] })]);
      }
      // Reihenfolge (ADR 0054): erst neue Größenpreise samt ihren Aufpreisen, dann geänderte Aufpreise der übrigen
      // Größen, entfernt wird zuletzt. So steht das Gericht zwischendurch nie ohne Preis da (`last_price`).
      for (const body of added) {
        sends.push([
          'added',
          async () => {
            const outcome = await api.setSizePrice(item.id, body);
            return outcome.status === 'ok' ? { status: 'ok', changed: outcome.changed } : outcome;
          },
        ]);
      }
      for (const extra of extras) {
        sends.push(['extras', () => api.changeOptionPrices(extra.optionId, extra.body)]);
      }
      for (const sizeId of removed) {
        sends.push(['removed', () => api.removeSizePrice(item.id, sizeId)]);
      }
      if (legal !== null) sends.push(['legal', () => api.changeLegal(item.id, legal.body)]);
      let last: ItemCommandOutcome = { status: 'ok', changed: false };
      for (const [step, send] of sends) {
        const outcome = await send();
        if (outcome.status !== 'ok') return { status: outcome.status, failedAt: step, outcome };
        last = outcome;
      }
      return { status: 'ok', failedAt: null, outcome: last };
    });
    if (result === null) return null;
    const failedAt = result.failedAt;
    const arrived = (step: PlanStep) =>
      failedAt === null || STEPS.indexOf(step) < STEPS.indexOf(failedAt);
    if (details !== null && arrived('details')) {
      applyLocally(item.id, (current) => ({
        ...current,
        name: details.name ?? current.name,
        item_number: details.item_number === undefined ? current.item_number : details.item_number,
      }));
    }
    if (prices.length > 0 && arrived('prices')) {
      applyLocally(item.id, (current) => ({
        ...current,
        variants: current.variants.map((v) => ({
          ...v,
          price_cents: prices.find((c) => c.variant_id === v.id)?.price_cents ?? v.price_cents,
        })),
      }));
    }
    if (extras.length > 0 && arrived('extras')) {
      applyLocally(item.id, (current) => ({
        ...current,
        options: current.options.map((o) => {
          const sent = extras.find((e) => e.optionId === o.id)?.body.surcharges;
          if (sent === undefined) return o;
          const kept = o.surcharges.filter((s) => !sent.some((n) => n.variant_id === s.variant_id));
          return { ...o, surcharges: [...kept, ...sent] };
        }),
      }));
    }
    if (legal !== null && arrived('legal')) {
      setFacts((current) => {
        const known = current?.get(item.id);
        if (current === null || known === undefined) return current;
        const next = new Map(current);
        next.set(item.id, {
          ...known,
          allergens: legal.body.allergens ?? known.allergens,
          tax_rate: legal.body.tax_rate ?? known.tax_rate,
        });
        return next;
      });
    }
    // Auch nach einem unklaren Ausgang: Der Stand des Servers zeigt, was angekommen ist.
    void load();
    if (failedAt === null) {
      closeSheet();
      say(
        legal === null
          ? `${plan.name} gespeichert. ${NEXT_CALL}`
          : `${plan.name} gespeichert und protokolliert.`,
      );
      return null;
    }
    const outcome = result.outcome;
    switch (outcome.status) {
      case 'session_expired':
        return null;
      case 'not_found':
        // Beim Setzen oder Entfernen eines Größenpreises fehlt die Größe oder ein Extra, nicht das Gericht.
        if (failedAt === 'added' || failedAt === 'removed') {
          return { field: 'form', text: SIZE_GONE, backToItem: true };
        }
        closeSheet();
        focusSoon(PAGE_TITLE_KEY);
        say(GONE);
        return null;
      case 'item_number_taken':
        return {
          field: 'number',
          text: `Nummer ${details?.item_number ?? ''} gibt es schon.`,
          backToItem: true,
        };
      case 'last_price':
        return { field: 'prices', text: LAST_PRICE, backToItem: true };
      case 'price_missing':
        return {
          field: 'form',
          text: 'Für eine neue Größe fehlt ein Aufpreis. Bitte alle Aufpreise eintragen, auch 0,00.',
          backToItem: true,
        };
      case 'has_single_price':
      case 'sizes_differ':
        return { field: 'form', text: categoryFailureText(outcome, plan.name), backToItem: true };
      case 'confirmation_stale':
        return { field: 'form', text: STALE, backToItem: true };
      default:
        return { field: 'form', text: ingredientFailureText(outcome), backToItem: false };
    }
  };

  // „Speichern“ im Blatt: Allergene und Steuersatz erst nach der Warnung, alles andere sofort.
  const savePlan = async (item: OrderingMenuItem, plan: ItemPlan): Promise<SaveFailure | null> => {
    if (
      plan.details === null &&
      plan.prices.length === 0 &&
      plan.added.length === 0 &&
      plan.removed.length === 0 &&
      plan.extras.length === 0 &&
      plan.legal === null
    ) {
      closeSheet();
      say(`${item.name} ist unverändert.`);
      return null;
    }
    if (plan.legal !== null) {
      setLegalAsk({ plan, error: null });
      return null;
    }
    return sendPlan(item, plan);
  };

  const confirmLegal = async (item: OrderingMenuItem, plan: ItemPlan) => {
    const failure = await sendPlan(item, plan);
    if (failure === null) return;
    if (failure.backToItem) {
      setLegalAsk(null);
      setSheetFailure({ field: failure.field, text: failure.text });
      setSheetFocus(SAVE_KEY);
      return;
    }
    setLegalAsk({ plan, error: failure.text });
  };

  const confirmArchive = async (item: OrderingMenuItem) => {
    const outcome = await runItem(item.id, () => api.archiveItem(item.id));
    if (outcome === null) return;
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      sheetItemIdRef.current = null;
      setSheetItemId(null);
      setArchiveAsk(null);
      setSheetFocus(undefined);
      setItemDraft(null);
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
    } else if (outcome.status === 'price_missing') {
      // Seine Größen wurden entfernt (ADR 0054); ohne Preis kommt nichts auf die Karte.
      say(`${item.name} hat keinen Preis mehr und lässt sich so nicht zurückholen.`);
    } else {
      sayFailure(outcome);
    }
    void load();
  };

  // Ein Extra anlegen, entfernen oder wiederherstellen, im selben Takt wie jede andere Änderung. Gilt für sich ab dem
  // Speichern; das Blatt bleibt offen. `null`: Es läuft schon eine Änderung.
  const runExtra = async (
    item: OrderingMenuItem,
    change: ExtraChange,
  ): Promise<ExtraOutcome | null> => {
    const outcome = await runItem<ExtraOutcome>(item.id, () => {
      switch (change.kind) {
        case 'create':
          return api.createOption(item.id, change.body);
        case 'archive':
          return api.archiveOption(change.optionId);
        case 'restore':
          return api.restoreOption(change.optionId);
      }
    });
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      if (change.kind === 'create' && 'optionId' in outcome) {
        const added = {
          id: outcome.optionId,
          name: change.name,
          surcharges: change.body.surcharges,
        };
        applyLocally(item.id, (current) => ({ ...current, options: [...current.options, added] }));
        say(`${change.name} angelegt. ${NEXT_CALL}`);
      } else if (change.kind === 'archive') {
        applyLocally(item.id, (current) => ({
          ...current,
          options: current.options.filter((o) => o.id !== change.optionId),
        }));
        setFacts((current) => {
          const known = current?.get(item.id);
          if (current === null || known === undefined) return current;
          const next = new Map(current);
          next.set(item.id, {
            ...known,
            removed_options: [
              { id: change.optionId, name: change.name },
              ...known.removed_options.filter((o) => o.id !== change.optionId),
            ],
          });
          return next;
        });
        say(`${change.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`);
      } else if (change.kind === 'restore') {
        setFacts((current) => {
          const known = current?.get(item.id);
          if (current === null || known === undefined) return current;
          const next = new Map(current);
          next.set(item.id, {
            ...known,
            removed_options: known.removed_options.filter((o) => o.id !== change.optionId),
          });
          return next;
        });
        say(`${change.name} ist wieder da, mit den alten Aufpreisen.`);
      }
    } else if (outcome.status === 'not_found') {
      say(GONE);
    } else if (change.kind === 'restore' && outcome.status === 'name_taken') {
      say(`${change.name} gibt es bei diesem Gericht schon. Erst das andere entfernen.`);
    } else if (change.kind === 'restore' && outcome.status === 'price_missing') {
      // Das Gericht bekam inzwischen einen Preis in einer Größe, für die das Extra keinen Aufpreis hat (ADR 0054).
      say(
        `${change.name} hat für eine neue Größe keinen Aufpreis und lässt sich so nicht zurückholen. Bitte neu anlegen.`,
      );
    } else if (change.kind === 'restore' && outcome.status !== 'session_expired') {
      say(extraFailureText(outcome));
    } else if (sheetItemIdRef.current !== item.id && outcome.status !== 'session_expired') {
      // Das Blatt ist zu, die Meldung am Formular sähe niemand.
      say(extraFailureText(outcome));
    }
    // Auch nach einem unklaren Ausgang: Der Stand des Servers zeigt, ob es angekommen ist.
    void load();
    return outcome;
  };

  // Pflicht-Auswahl (ADR 0055): Gruppe oder Option anlegen, ändern, entfernen oder übernehmen, im selben Takt wie
  // jede andere Änderung. Gilt für sich ab dem Speichern; das Blatt bleibt offen und zeigt danach die neue Karte. Die
  // Sperre hält bis nach dem Neuladen: Sonst gäbe es einen Moment mit offenem Formular, freiem Knopf und alter Karte.
  // `null`: Es läuft schon eine Änderung.
  const runChoice = async (
    item: OrderingMenuItem,
    change: ChoiceChange,
  ): Promise<ChoiceResult | null> => {
    const send = (): Promise<ChoiceOutcome> => {
      switch (change.kind) {
        case 'create-group':
          return api.createChoiceGroup(item.id, change.body);
        case 'rename-group':
          return api.renameChoiceGroup(change.groupId, change.name);
        case 'remove-group':
          return api.removeChoiceGroup(change.groupId);
        case 'create-choice':
          return api.createChoice(change.groupId, change.body);
        case 'update-choice':
          return api.updateChoice(change.choiceId, change.body);
        case 'remove-choice':
          return api.removeChoice(change.choiceId);
        case 'copy':
          return api.copyChoiceGroups(item.id, {
            from_item_id: change.from.id,
            idempotency_key: change.key,
          });
      }
    };
    const done = await runItem(item.id, async () => {
      const answer = await send();
      // Was danach dasteht, kommt aus der Karte; auch nach einem unklaren Ausgang zeigt sie, ob es ankam.
      const menu = answer.status === 'session_expired' ? null : await loadMenu();
      return { status: answer.status, answer, menu };
    });
    if (done === null) return null;
    // `null`: Die neue Karte kam nicht; das Blatt zeigt noch den alten Stand.
    const fresh =
      done.menu === null ? undefined : allItems(done.menu).find((i) => i.id === item.id);
    // Das Gericht steht nicht mehr auf der Karte: Das Blatt schließt sich, und `loadMenu` hat es schon angesagt.
    if (done.menu !== null && fresh === undefined) return { outcome: done.answer, groups: null };
    const groups = fresh?.choice_groups ?? null;
    const outcome = removedAfterAll(change, done.answer, groups);
    if (outcome.status === 'ok') {
      say(groups === null ? SAVED_WITHOUT_RELOAD : choiceSavedText(change, outcome, groups));
    } else if (outcome.status === 'not_found') {
      say(GONE);
    } else if (sheetItemIdRef.current !== item.id && outcome.status !== 'session_expired') {
      // Das Blatt ist zu, die Meldung am Formular sähe niemand.
      say(choiceFailureText(outcome));
    }
    return { outcome, groups };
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

  // Kategorien: im selben Takt wie jede andere Änderung, das Blatt bleibt offen. Sofort sichtbar, was angekommen ist;
  // die neue Lesung bringt danach den Stand des Servers (auch nach unklarem Ausgang).
  const changeCategories = (
    change: (current: readonly MaintenanceCategory[]) => readonly MaintenanceCategory[],
  ) => setCategories((current) => (current === null ? current : change(current)));

  const categoryName = (id: string) => categories?.find((c) => c.id === id)?.name ?? '';

  // Was nicht angekommen ist: `not_found` sagt immer an; jede andere Ablehnung zeigt das Blatt selbst, ist es schon zu
  // (`sheetShown` gilt im Moment der Antwort), wird sie angesagt.
  const sayCategoryRejection = (
    outcome: CategoryCommandOutcome | CreateCategoryOutcome | CreateSizeOutcome,
    name: string,
    sheetShown: boolean,
  ) => {
    if (outcome.status === 'ok' || outcome.status === 'session_expired') return;
    if (outcome.status === 'not_found') say(GONE);
    else if (!sheetShown) say(categoryFailureText(outcome, name));
  };

  const createCategory = async (
    body: CreateMenuCategoryBody,
  ): Promise<CreateCategoryOutcome | null> => {
    const outcome = await runItem('categories', () => api.createCategory(body));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories((current) => [
        ...current.filter((c) => c.id !== outcome.categoryId),
        { id: outcome.categoryId, name: body.name, item_count: 0 },
      ]);
      say(`${body.name} angelegt. Neue Artikel können jetzt hinein.`);
    }
    sayCategoryRejection(outcome, body.name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const renameCategory = async (
    id: string,
    name: string,
  ): Promise<CategoryCommandOutcome | null> => {
    const outcome = await runItem('categories', () => api.renameCategory(id, name));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories((current) => current.map((c) => (c.id === id ? { ...c, name } : c)));
      say(`Kategorie heißt jetzt ${name}.`);
    }
    sayCategoryRejection(outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const moveCategory = async (
    id: string,
    position: number,
  ): Promise<CategoryCommandOutcome | null> => {
    const name = categoryName(id);
    const outcome = await runItem('categories', () => api.moveCategory(id, position));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories((current) => {
        const moving = current.find((c) => c.id === id);
        if (moving === undefined) return current;
        const rest = current.filter((c) => c.id !== id);
        rest.splice(position, 0, moving);
        return rest;
      });
      say(`${name} steht jetzt an Platz ${position + 1}. Gilt ab sofort für Karte und Annahme.`);
    }
    sayCategoryRejection(outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const removeCategory = async (id: string): Promise<CategoryCommandOutcome | null> => {
    const name = categoryName(id);
    const outcome = await runItem('categories', () => api.removeCategory(id));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories((current) => current.filter((c) => c.id !== id));
      if (categoryId === id) setCategoryId(null);
      say(`${name} entfernt.`);
    }
    sayCategoryRejection(outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  // Größen einer Kategorie: anlegen, umbenennen, verschieben, entfernen, im selben Takt wie jede andere Änderung.
  const changeSizes = (
    categoryId: string,
    change: (current: readonly MaintenanceSize[]) => readonly MaintenanceSize[],
  ) =>
    changeCategories((current) =>
      current.map((c) => (c.id === categoryId ? { ...c, sizes: change(c.sizes ?? []) } : c)),
    );
  const sizeName = (categoryId: string, sizeId: string) =>
    categories?.find((c) => c.id === categoryId)?.sizes?.find((z) => z.id === sizeId)?.name ?? '';

  const createSize = async (
    categoryId: string,
    body: CreateCategorySizeBody,
  ): Promise<CreateSizeOutcome | null> => {
    const outcome = await runItem('sizes', () => api.createSize(categoryId, body));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => [
        ...current.filter((z) => z.id !== outcome.sizeId),
        { id: outcome.sizeId, name: body.name, priced_items: 0, sole_items: 0 },
      ]);
      say(`${body.name} angelegt. Bestellbar, sobald ein Gericht dafür einen Preis hat.`);
    }
    sayCategoryRejection(outcome, body.name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const renameSize = async (
    categoryId: string,
    id: string,
    name: string,
  ): Promise<SizeCommandOutcome | null> => {
    const outcome = await runItem('sizes', () => api.renameSize(id, name));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => current.map((z) => (z.id === id ? { ...z, name } : z)));
      say(`Größe heißt jetzt ${name}.`);
    }
    sayCategoryRejection(outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const moveSize = async (
    categoryId: string,
    id: string,
    position: number,
  ): Promise<SizeCommandOutcome | null> => {
    const name = sizeName(categoryId, id);
    const outcome = await runItem('sizes', () => api.moveSize(id, position));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => {
        const moving = current.find((z) => z.id === id);
        if (moving === undefined) return current;
        const rest = current.filter((z) => z.id !== id);
        rest.splice(position, 0, moving);
        return rest;
      });
      say(`${name} steht jetzt an Platz ${position + 1}. Gilt ab sofort für Karte und Annahme.`);
    }
    sayCategoryRejection(outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const removeSize = async (categoryId: string, id: string): Promise<SizeCommandOutcome | null> => {
    const name = sizeName(categoryId, id);
    const outcome = await runItem('sizes', () => api.removeSize(id));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => current.filter((z) => z.id !== id));
      say(`${name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`);
    }
    sayCategoryRejection(outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  // Ohne Pflege-Lesung steht das Blatt mit dem Namen da und zeigt, dass die Größen fehlen.
  // Kategorien und Größen sind zwei Blätter derselben Pflege: Was im einen gespeichert wird, sperrt auch das andere.
  const sheetSaving = itemBusy === 'categories' || itemBusy === 'sizes';
  const sizesCategory: MaintenanceCategory | null =
    sizesOf === null
      ? null
      : categories === null
        ? sizesOf
        : (categories.find((c) => c.id === sizesOf.id) ?? null);

  const itemName = (itemId: string): string | null =>
    menu === null ? null : (allItems(menu).find((i) => i.id === itemId)?.name ?? null);

  const archivedCounts = new Map<string, number>();
  if (archivedState.kind === 'ready') {
    for (const item of archivedState.items) {
      archivedCounts.set(item.category_id, (archivedCounts.get(item.category_id) ?? 0) + 1);
    }
  }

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
      onPress={() => {
        setNewOpen(true);
        // Ohne Pflege-Lesung sind die Größen der Kategorien unbekannt: gleich noch einmal fragen.
        if (categories === null) void reloadMaintenance();
      }}
    />
  );
  // Ansehen geht immer, auch ohne Verbindung; gesperrt sind dann nur die Änderungen im Blatt.
  const headButtons = (
    <div className="panel__acts">
      <ActButton
        label="Kategorien"
        icon={<ListIcon />}
        popup
        why={null}
        focusKey={CATEGORIES_KEY}
        counts={() => true}
        onBlocked={say}
        onPress={() => {
          categoriesOpenRef.current = true;
          setCategoriesOpen(true);
        }}
      />
      {newItemButton}
    </div>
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
            {headButtons}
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
                {headButtons}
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
                            {facts?.get(item.id)?.allergens.length === 0 ? (
                              <span className="item__sub">{WITHOUT_ALLERGENS}</span>
                            ) : null}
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
                                setItemDraft(null);
                                setSheetFailure(null);
                                setLegalAsk(null);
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
            setSheetFailure(null);
            setSheetFocus(ARCHIVE_ASK_KEY);
          }}
          onBlocked={say}
        />
      ) : legalAsk !== null ? (
        <LegalSheet
          name={legalAsk.plan.name}
          lines={legalAsk.plan.legal?.lines ?? []}
          why={changeWhy}
          error={legalAsk.error}
          said={toast}
          onConfirm={() => void confirmLegal(sheetItem, legalAsk.plan)}
          onBack={() => {
            setLegalAsk(null);
            setSheetFailure(null);
            setSheetFocus(SAVE_KEY);
          }}
          onBlocked={say}
        />
      ) : (
        <ItemSheet
          key={sheetItem.id}
          item={sheetItem}
          categoryName={sheetCategory?.name ?? null}
          categories={newCategories}
          categoryId={sheetCategory?.id ?? null}
          facts={facts?.get(sheetItem.id) ?? null}
          blockedReason={blockedReason}
          busy={busy?.itemId === sheetItem.id ? busy : null}
          anyBusy={busy !== null || itemBusy !== null}
          saving={itemBusy === sheetItem.id}
          said={toast}
          onChange={runChange}
          onBlocked={say}
          onClose={closeSheet}
          onDraftChange={setDraftOpen}
          onSave={(plan) => savePlan(sheetItem, plan)}
          onAskArchive={() => setArchiveAsk({ error: null })}
          onExtra={(change) => runExtra(sheetItem, change)}
          onChoice={(change) => runChoice(sheetItem, change)}
          choiceSources={choiceSourcesFor(menu, sheetItem.id)}
          draft={itemDraft}
          onDraft={setItemDraft}
          initialFailure={sheetFailure}
          {...(sheetFocus === undefined ? {} : { initialFocusKey: sheetFocus })}
        />
      )}
      {categoriesOpen ? (
        <CategoriesSheet
          categories={categories}
          loadFailed={categories === null && archivedState.kind === 'failed'}
          archivedCounts={archivedCounts}
          why={blockedReason}
          saving={sheetSaving}
          said={toast}
          onCreate={createCategory}
          onRename={renameCategory}
          onMove={moveCategory}
          onRemove={removeCategory}
          onReload={reloadMaintenance}
          onSay={say}
          onClose={() => {
            categoriesOpenRef.current = false;
            setCategoriesOpen(false);
            setCategoriesFocus(undefined);
            focusSoon(CATEGORIES_KEY);
          }}
          onSizes={(category) => {
            const shown = { id: category.id, name: category.name };
            sizesOfRef.current = shown;
            // Ab jetzt sagt eine späte Ablehnung der Kategorien die Seite an; das Blatt ist weg.
            categoriesOpenRef.current = false;
            setCategoriesOpen(false);
            setSizesOf(shown);
            // Ohne Größen in der Lesung: gleich noch einmal fragen.
            if (category.sizes === undefined) void reloadMaintenance();
          }}
          onBlocked={say}
          {...(categoriesFocus === undefined ? {} : { initialFocusKey: categoriesFocus })}
        />
      ) : null}
      {sizesCategory === null ? null : (
        <SizesSheet
          key={sizesCategory.id}
          category={sizesCategory}
          itemName={itemName}
          loadFailed={sizesCategory.sizes === undefined && !maintenanceLoading}
          why={blockedReason}
          saving={sheetSaving}
          said={toast}
          onCreate={(body) => createSize(sizesCategory.id, body)}
          onRename={(id, name) => renameSize(sizesCategory.id, id, name)}
          onMove={(id, position) => moveSize(sizesCategory.id, id, position)}
          onRemove={(id) => removeSize(sizesCategory.id, id)}
          onReload={reloadMaintenance}
          onSay={say}
          onClose={() => {
            sizesOfRef.current = null;
            categoriesOpenRef.current = true;
            setSizesOf(null);
            setCategoriesFocus(`cat-sizes-${sizesCategory.id}`);
            setCategoriesOpen(true);
          }}
          onBlocked={say}
        />
      )}
      {newOpen ? (
        <NewItemSheet
          categories={newCategories}
          sizes={categories !== null ? 'ready' : maintenanceLoading ? 'loading' : 'failed'}
          onReload={reloadMaintenance}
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
