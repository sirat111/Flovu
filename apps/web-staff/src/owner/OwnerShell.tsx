import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  ArchivedMenuItem,
  CreateMenuItemBody,
  MaintenanceCategory,
  OrderingMenuItem,
} from '@fluvo/schemas';
import type {
  CreateIngredientOutcome,
  CreateItemOutcome,
  IngredientCommandOutcome,
  ItemCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { missingItemCount } from '../menu-incomplete';
import { PageAccessScope } from '../operator/write-lock';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { ARCHIVE_TOGGLE_KEY, ArchivedPanel } from './ArchivedPanel';
import { ArchivedPriceSheet, type ArchivedPricePlan } from './ArchivedPriceSheet';
import { CategoriesSheet, SizesSheet } from './CategoriesSheet';
import { useChangeLock } from './change-lock';
import {
  choiceFailureText,
  choiceSavedText,
  removedAfterAll,
  SAVED_WITHOUT_RELOAD,
  type ChoiceChange,
  type ChoiceOutcome,
  type ChoiceResult,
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
  SAVE_KEY,
  type ItemDraft,
  type ItemPlan,
  type SaveFailure,
} from './ItemSheet';
import { ItemSheets } from './ItemSheets';
import {
  allItems,
  CATEGORIES_KEY,
  GONE,
  PAGE_TITLE_KEY,
  type PendingFocus,
  type PriceSheet,
  type SizesOf,
} from './menu-page';
import { BUSY_WHY, listText, NEXT_CALL } from './menu-text';
import { MenuHeadActions, MenuTitle, NEW_ITEM_KEY } from './MenuHead';
import { MenuLanes } from './MenuLanes';
import { MenuSearchPanel } from './MenuSearchPanel';
import { MenuStateNotes } from './MenuStateNotes';
import { NewItemSheet } from './NewItemSheet';
import { useItemPlan } from './use-item-plan';
import { useMaintenanceCommands } from './use-maintenance-commands';
import { useMenuLoadState, useOwnerLoad } from './use-owner-load';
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
const NO_CATEGORY_WHY =
  'Es gibt noch keine Kategorie, in die ein Artikel kommen kann. Erst unter „Kategorien“ eine anlegen.';
const PRICE_GONE =
  'Diese Größe oder ein Extra gibt es nicht mehr. Die Liste ist neu geladen, bitte prüfen.';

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

interface Said {
  readonly id: number;
  readonly text: string;
}

function focusOwnerKey(root: HTMLElement | null, key: string): boolean {
  const target = root?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`);
  if (target === null || target === undefined) return false;
  target.focus();
  return true;
}

// Im Betreiber-Zugriff (ADR 0075) öffnet die Befugnis `menu` die ganze Seite samt ihren Blättern; ohne sie steht der Grund
// der Sperre unter dem Titel und im Kopf jedes Blatts.
export function OwnerShell(props: OwnerShellProps) {
  return (
    <PageAccessScope permission="menu">
      <OwnerShellPage {...props} />
    </PageAccessScope>
  );
}

function OwnerShellPage({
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
  const loaded = useMenuLoadState();
  const { menuState, setMenuState, archivedState, setArchivedState } = loaded;
  const { categories, setCategories, facts, setFacts, maintenanceLoading } = loaded;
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
  const [newOpen, setNewOpen] = useState(false);
  const [priceSheet, setPriceSheet] = useState<PriceSheet | null>(null);
  // Gilt sofort beim Schließen: Eine Antwort, die danach ankommt, sagt die Seite an.
  const priceSheetRef = useRef<PriceSheet | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  // Blatt „Größen“ einer Kategorie (ADR 0054); ersetzt das Blatt „Kategorien“, „Zurück“ führt dorthin zurück. Der Name
  // trägt das Blatt, solange die Pflege-Lesung fehlt, und die Ansage, wenn die Kategorie verschwindet.
  const [sizesOf, setSizesOf] = useState<SizesOf | null>(null);
  // Gilt sofort beim Schließen, wie beim Blatt „Kategorien“; die Pflege-Lesung prüft daran, ob die Kategorie noch da ist.
  const sizesOfRef = useRef<SizesOf | null>(null);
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

  const blockedReason = useChangeLock(connection, OFFLINE_WHY, DEGRADED_WHY, 'menu');
  const { backCount } = useOutageChanges(connection);

  const priceTarget =
    priceSheet === null || archivedState.kind !== 'ready'
      ? null
      : (archivedState.items.find((i) => i.id === priceSheet.itemId) ?? null);
  const priceSheetShown = priceSheet !== null && priceTarget !== null;

  useWorkHold(
    busy !== null ||
      itemBusy !== null ||
      draftOpen ||
      newOpen ||
      categoriesOpen ||
      sizesOf !== null ||
      legalAsk !== null ||
      priceSheetShown,
  );

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const { load, loadMenu, loadMaintenance, reloadMaintenance } = useOwnerLoad({
    api,
    say,
    backCount,
    loaded,
    nowRef,
    onSessionExpiredRef,
    pendingFocusRef,
    sheetItemIdRef,
    sizesOfRef,
    categoriesOpenRef,
    priceSheetRef,
    sendingRef,
    setSizesOf,
    setCategoriesFocus,
    setPriceSheet,
    setSheetItemId,
    setArchiveAsk,
    setLegalAsk,
    setItemDraft,
    setDraftOpen,
  });

  const sheetOpen =
    sheetItemId !== null || newOpen || categoriesOpen || sizesOf !== null || priceSheetShown;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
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
    // `setMenuState` stammt aus dem Ladezustand und ist wie jeder Setter immer derselbe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const { savePlan, confirmLegal } = useItemPlan({
    api,
    runItem,
    applyLocally,
    setFacts,
    load,
    categories,
    closeSheet,
    say,
    focusSoon,
    setLegalAsk,
    setSheetFailure,
    setSheetFocus,
  });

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

  const openPriceSheet = (item: ArchivedMenuItem) => {
    const next = { itemId: item.id, name: item.name, formId: crypto.randomUUID() };
    priceSheetRef.current = next;
    setPriceSheet(next);
  };

  const closePriceSheet = () => {
    const shown = priceSheetRef.current;
    priceSheetRef.current = null;
    setPriceSheet(null);
    if (shown !== null) focusSoon(`price-${shown.itemId}`);
  };

  // Ein abgenommenes Gericht ohne Preis (ADR 0054 Nachtrag): erst die Preise samt Aufpreisen, dann zurück auf die Karte.
  // Die erste Ablehnung hält an; was davor ankam, gilt. Steht der Preis und scheitert nur das Zurückholen, sagt die Seite
  // genau das. `null`: erledigt, angesagt oder es läuft schon eine Änderung.
  const priceArchived = async (
    item: ArchivedMenuItem,
    formId: string,
    plan: ArchivedPricePlan,
  ): Promise<string | null> => {
    // Was schon steht, wenn ein späterer Preis abgelehnt wird: die Größen in ihrer Reihenfolge.
    const saved: string[] = [];
    const sizeName = (sizeId: string) =>
      categories?.flatMap((c) => c.sizes ?? []).find((size) => size.id === sizeId)?.name ?? '';
    const done = await runItem(item.id, async () => {
      const sends =
        plan.kind === 'single'
          ? [{ name: null, send: () => api.setSinglePrice(item.id, plan.body) }]
          : plan.prices.map((body) => ({
              name: sizeName(body.size_id),
              send: () => api.setSizePrice(item.id, body),
            }));
      for (const { name, send } of sends) {
        const outcome = await send();
        if (outcome.status !== 'ok')
          return { status: outcome.status, step: 'price', outcome } as const;
        if (name !== null) saved.push(name);
      }
      const outcome = await api.restoreItem(item.id);
      return { status: outcome.status, step: 'restore', outcome } as const;
    });
    if (done === null || done.status === 'session_expired') return null;
    // Das Blatt ist dasselbe, das gesendet hat: Dann gehört eine Ablehnung des Preises an seine Felder.
    const stillOpen = priceSheetRef.current?.formId === formId;
    if (done.step === 'price') {
      void load();
      const outcome = done.outcome;
      const reason =
        outcome.status === 'price_missing'
          ? 'Für ein Extra fehlt der Aufpreis. Die Liste ist neu geladen, bitte prüfen.'
          : outcome.status === 'not_found'
            ? PRICE_GONE
            : outcome.status === 'has_price'
              ? `${item.name} hat inzwischen einen Preis. Die Liste ist neu geladen.`
              : ingredientFailureText(outcome);
      const text =
        saved.length === 0 ? reason : `Gespeichert ist schon: ${listText(saved)}. ${reason}`;
      const open = priceSheetRef.current;
      if (stillOpen && open !== null && saved.length > 0) {
        const next = { ...open, selfPriced: true };
        priceSheetRef.current = next;
        setPriceSheet(next);
      }
      if (stillOpen) return text;
      say(text);
      return null;
    }
    if (stillOpen) {
      priceSheetRef.current = null;
      setPriceSheet(null);
    }
    if (done.status === 'ok') {
      setArchivedState((current) =>
        current.kind === 'ready'
          ? { ...current, items: current.items.filter((i) => i.id !== item.id) }
          : current,
      );
      focusSoon(ARCHIVE_TOGGLE_KEY);
      // Der Name aus der neuen Karte: Er kann sich inzwischen geändert haben.
      const fresh = await loadMenu();
      void loadMaintenance();
      const name =
        (fresh === null ? undefined : allItems(fresh).find((i) => i.id === item.id)?.name) ??
        item.name;
      say(`${name} hat einen Preis und ist wieder auf der Karte.`);
      return null;
    }
    void load();
    if (done.status === 'unclear') {
      // Ob es angekommen ist, zeigt erst die neue Lesung; die Zeile kann dann schon fehlen.
      focusSoon(ARCHIVE_TOGGLE_KEY);
      say(
        `Der Preis von ${item.name} ist gespeichert; ob es zurück auf der Karte ist, ist unklar. Die Liste ist neu geladen.`,
      );
      return null;
    }
    focusSoon(done.status === 'price_missing' ? `price-${item.id}` : `restore-${item.id}`, true);
    say(
      done.status === 'price_missing'
        ? `${item.name} hat inzwischen wieder keinen Preis und ist nicht zurück. Unten „Preis eintragen“.`
        : `Der Preis von ${item.name} ist gespeichert, zurück auf der Karte ist es noch nicht. Unten „Wiederherstellen“ noch einmal versuchen.`,
    );
    return null;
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

  const {
    createCategory,
    renameCategory,
    moveCategory,
    removeCategory,
    createSize,
    renameSize,
    moveSize,
    removeSize,
  } = useMaintenanceCommands({
    api,
    runItem,
    load,
    categories,
    categoryId,
    setCategories,
    setCategoryId,
    say,
    categoriesOpenRef,
    sizesOfRef,
  });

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

  const items = menu === null ? [] : allItems(menu);
  const offCount = items.filter((item) => !item.available).length;
  const missing = menu === null ? 0 : missingItemCount(menu);
  const empty = menu !== null && items.length === 0;
  const liveText = toast?.text ?? '';
  const changeWhy = blockedReason ?? (busy !== null || itemBusy !== null ? BUSY_WHY : null);
  const newCategories: readonly MaintenanceCategory[] =
    categories ?? (menu === null ? [] : menu.categories.map(({ id, name }) => ({ id, name })));
  const newWhy = blockedReason ?? (newCategories.length === 0 ? NO_CATEGORY_WHY : null);
  const headButtons = (
    <MenuHeadActions
      newWhy={newWhy}
      onBlocked={say}
      onCategories={() => {
        categoriesOpenRef.current = true;
        setCategoriesOpen(true);
      }}
      onNewItem={() => {
        setNewOpen(true);
        // Ohne Pflege-Lesung sind die Größen der Kategorien unbekannt: gleich noch einmal fragen.
        if (categories === null) void reloadMaintenance();
      }}
    />
  );

  return (
    <div className="owner-page" ref={rootRef}>
      <main className="page" inert={sheetOpen}>
        <MenuTitle
          headingRef={headingRef}
          onShowOverview={onShowOverview}
          count={menu === null || empty ? null : { items: items.length, off: offCount }}
        />
        <MenuStateNotes
          menuState={menuState}
          connection={connection}
          timezone={timezone}
          onRetry={() => void load()}
        />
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
            <MenuSearchPanel
              query={query}
              onQuery={setQuery}
              categories={menu.categories}
              categoryId={categoryId}
              onCategory={setCategoryId}
              missing={missing}
              actions={headButtons}
            />
            <MenuLanes
              searchId={searchId}
              categories={menu.categories}
              categoryId={categoryId}
              query={query}
              facts={facts}
              changeWhy={changeWhy}
              onBlocked={say}
              onToggle={(item) => void toggleAvailability(item)}
              onEdit={(item) => {
                sheetItemIdRef.current = item.id;
                setSheetFocus(undefined);
                setItemDraft(null);
                setSheetFailure(null);
                setLegalAsk(null);
                setSheetItemId(item.id);
              }}
            />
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
            onPrice={openPriceSheet}
            onBlocked={say}
          />
        )}
      </main>
      {priceSheet === null || priceTarget === null ? null : (
        <ArchivedPriceSheet
          key={priceSheet.formId}
          item={priceTarget}
          sizes={categories?.find((c) => c.id === priceTarget.category_id)?.sizes ?? []}
          why={blockedReason}
          sending={itemBusy === priceTarget.id}
          said={toast}
          onSave={(plan) => priceArchived(priceTarget, priceSheet.formId, plan)}
          onClose={closePriceSheet}
          onBlocked={say}
        />
      )}
      {sheetItem === null ? null : (
        <ItemSheets
          menu={menu}
          item={sheetItem}
          archiveAsk={archiveAsk}
          legalAsk={legalAsk}
          why={changeWhy}
          categories={newCategories}
          facts={facts}
          blockedReason={blockedReason}
          busy={busy}
          itemBusy={itemBusy}
          said={toast}
          onConfirmArchive={() => void confirmArchive(sheetItem)}
          onArchiveBack={() => {
            setArchiveAsk(null);
            setSheetFailure(null);
            setSheetFocus(ARCHIVE_ASK_KEY);
          }}
          onConfirmLegal={(plan) => void confirmLegal(sheetItem, plan)}
          onLegalBack={() => {
            setLegalAsk(null);
            setSheetFailure(null);
            setSheetFocus(SAVE_KEY);
          }}
          onChange={runChange}
          onBlocked={say}
          onClose={closeSheet}
          onDraftChange={setDraftOpen}
          onSave={(plan) => savePlan(sheetItem, plan)}
          onAskArchive={() => setArchiveAsk({ error: null })}
          onExtra={(change) => runExtra(sheetItem, change)}
          onChoice={(change) => runChoice(sheetItem, change)}
          draft={itemDraft}
          onDraft={setItemDraft}
          initialFailure={sheetFailure}
          sheetFocus={sheetFocus}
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
