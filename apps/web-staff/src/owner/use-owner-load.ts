import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { MaintenanceCategory, MaintenanceItem, OrderingMenu } from '@fluvo/schemas';
import type { OwnerMenuApi } from '../api/owner-menu';
import { ARCHIVE_TOGGLE_KEY, type ArchivedState } from './ArchivedPanel';
import {
  allItems,
  CATEGORIES_KEY,
  PAGE_TITLE_KEY,
  type MenuState,
  type PendingFocus,
  type PriceSheet,
  type SizesOf,
} from './menu-page';

// Laden der Seite „Speisekarte“: die Karte der Annahme (`GET /menu`, Regel 9) und die Pflege-Lesung. Zwei Hooks, weil
// die Zustände ganz oben in der Seite stehen, das Laden aber erst nach den Effekten der Seite, die vor ihm laufen.

type Categories = readonly MaintenanceCategory[] | null;
type Facts = ReadonlyMap<string, MaintenanceItem> | null;

export interface MenuLoadState {
  readonly menuState: MenuState;
  readonly setMenuState: Dispatch<SetStateAction<MenuState>>;
  readonly archivedState: ArchivedState;
  readonly setArchivedState: Dispatch<SetStateAction<ArchivedState>>;
  readonly categories: Categories;
  readonly setCategories: Dispatch<SetStateAction<Categories>>;
  readonly facts: Facts;
  readonly setFacts: Dispatch<SetStateAction<Facts>>;
  readonly maintenanceLoading: boolean;
  readonly setMaintenanceLoading: Dispatch<SetStateAction<boolean>>;
}

export function useMenuLoadState(): MenuLoadState {
  const [menuState, setMenuState] = useState<MenuState>({ kind: 'loading' });
  const [archivedState, setArchivedState] = useState<ArchivedState>({ kind: 'loading' });
  const [categories, setCategories] = useState<Categories>(null);
  // Allergene und Steuersatz je Gericht aus der Pflege-Lesung; `null`: (noch) nicht geladen.
  const [facts, setFacts] = useState<Facts>(null);
  // Eine Pflege-Lesung läuft; danach steht fest, ob Größen fehlen.
  const [maintenanceLoading, setMaintenanceLoading] = useState(true);
  return {
    menuState,
    setMenuState,
    archivedState,
    setArchivedState,
    categories,
    setCategories,
    facts,
    setFacts,
    maintenanceLoading,
    setMaintenanceLoading,
  };
}

export interface OwnerLoadInputs {
  readonly api: OwnerMenuApi;
  readonly say: (text: string) => void;
  // Rückkehr nach online, gezählt: Jede liest neu.
  readonly backCount: number;
  readonly loaded: Pick<
    MenuLoadState,
    'setMenuState' | 'setArchivedState' | 'setCategories' | 'setFacts' | 'setMaintenanceLoading'
  >;
  // Refs der Seite: Sie gelten sofort, auch für eine Antwort, die nach dem Schließen eines Blatts ankommt.
  readonly nowRef: { readonly current: () => Date };
  readonly onSessionExpiredRef: { readonly current: () => void };
  readonly pendingFocusRef: { current: PendingFocus | null };
  readonly sheetItemIdRef: { current: string | null };
  readonly sizesOfRef: { current: SizesOf | null };
  readonly categoriesOpenRef: { current: boolean };
  readonly priceSheetRef: { current: PriceSheet | null };
  readonly sendingRef: { readonly current: boolean };
  // Blätter, die eine Lesung schließt, wenn ihr Ziel verschwunden ist.
  readonly setSizesOf: (shown: SizesOf | null) => void;
  readonly setCategoriesFocus: (key: string | undefined) => void;
  readonly setPriceSheet: (sheet: PriceSheet | null) => void;
  readonly setSheetItemId: (id: string | null) => void;
  readonly setArchiveAsk: (ask: null) => void;
  readonly setLegalAsk: (ask: null) => void;
  readonly setItemDraft: (draft: null) => void;
  readonly setDraftOpen: (open: boolean) => void;
}

export interface OwnerLoad {
  // Karte und Pflege-Lesung zusammen.
  readonly load: () => Promise<void>;
  readonly loadMenu: () => Promise<OrderingMenu | null>;
  readonly loadMaintenance: () => Promise<boolean>;
  readonly reloadMaintenance: () => Promise<boolean>;
}

export function useOwnerLoad({
  api,
  say,
  backCount,
  loaded: { setMenuState, setArchivedState, setCategories, setFacts, setMaintenanceLoading },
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
}: OwnerLoadInputs): OwnerLoad {
  const loadSeqRef = useRef(0);
  const maintenanceSeqRef = useRef(0);

  // Die Pflege-Lesung kann für sich scheitern: Die Karte bleibt nutzbar, nur das Abgenommene fehlt. Der neueste Abruf
  // gewinnt.
  // `true`: Diese Lesung ist angekommen.
  const loadMaintenance = useCallback(
    async (): Promise<boolean> => {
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
      // Das Gericht des Blatts „Preis eintragen“ steht nicht mehr unter dem Abgenommenen (anderswo zurückgeholt) oder hat
      // anderswo einen Preis bekommen: Das Blatt schließt sich einmal sichtbar, außer solange eine Änderung läuft.
      const priced = priceSheetRef.current;
      if (extra.status === 'ok' && priced !== null && !sendingRef.current) {
        const target = extra.maintenance.archived.find((i) => i.id === priced.itemId);
        if (target === undefined || (target.variants.length > 0 && priced.selfPriced !== true)) {
          priceSheetRef.current = null;
          setPriceSheet(null);
          pendingFocusRef.current = {
            key: target === undefined ? ARCHIVE_TOGGLE_KEY : `restore-${priced.itemId}`,
            untilLoad: false,
          };
          say(
            target === undefined
              ? `${priced.name} ist nicht mehr unter „Von der Karte genommen“.`
              : `${priced.name} hat inzwischen einen Preis. Zurückholen geht unten.`,
          );
        }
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
    },
    // Refs und Setter der Seite sind über ihre ganze Lebenszeit dieselben Objekte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, say],
  );

  // Der neueste Abruf gewinnt; ein Fehler lässt den letzten Stand stehen.
  // Die gelesene Karte; `null`: Sie kam nicht. Hat eine neuere Lesung übernommen, gilt deren Karte: Sie ist mindestens
  // so neu wie diese.
  const latestMenuLoadRef = useRef<Promise<OrderingMenu | null> | null>(null);
  const loadMenu = useCallback(
    (): Promise<OrderingMenu | null> => {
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
          if (pending?.untilLoad === true)
            pendingFocusRef.current = { ...pending, untilLoad: false };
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
    },
    // Refs und Setter der Seite sind über ihre ganze Lebenszeit dieselben Objekte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, say],
  );

  const load = useCallback(async () => {
    await Promise.all([loadMenu(), loadMaintenance()]);
  }, [loadMenu, loadMaintenance]);

  // Erneut fragen, weil ein Blatt die Lesung braucht: Bis sie ankommt, zeigt es „lädt“ statt eines Fehlers.
  const reloadMaintenance = (): Promise<boolean> => {
    setMaintenanceLoading(true);
    return loadMaintenance();
  };

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void loadMenu();
    void loadMaintenance();
  }, [backCount, loadMenu, loadMaintenance]);

  return { load, loadMenu, loadMaintenance, reloadMaintenance };
}
