import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type SessionInfo } from '@fluvo/schemas';
import type { NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';

// Modus „Tastatur offen“ auf „Neue Bestellung“: Hat dort ein Eingabefeld den Fokus und ist die sichtbare
// Höhe (`visualViewport.height`, ohne visualViewport `innerHeight`) unter 600 px, trägt die Hülle die
// Klasse `kb-open`; die Leiste „Ansichten“ ist dann nicht im Baum, damit weder Tab-Reihenfolge noch
// Vorleser sie finden. Geprüft wird beim Fokus sofort und 120 ms danach (die Tastatur geht erst nach dem
// Fokus auf), bei jeder Größenänderung, und nach dem Verlassen eines Feldes erst, wenn der Wechsel des
// Fokus abgeschlossen ist — so bleibt der Modus beim Wechsel von Feld zu Feld ohne Flackern stehen. Wer
// die Seite verlässt, nimmt Klasse und Horcher mit. Wie die Seite im Modus aussieht, prüft
// e2e/tastatur-offen.spec.ts im echten Browser. jsdom kennt kein visualViewport: eine Attrappe steht an
// seiner Stelle. Erfundene Testdaten.

const KB_OPEN = 'kb-open';
const SEARCH_LABEL = /^Artikel · Nummer oder Name/;

// Sichtbare Fläche wie im Browser: Höhe und Zoomfaktor lesbar, Horcher für `resize`; `resizeTo` ändert
// die Höhe und meldet es wie die aufgehende oder schließende Bildschirmtastatur. Beim Zwei-Finger-Zoom
// schrumpft `height` um den Faktor `scale`, ohne dass eine Tastatur aufgeht.
class FakeVisualViewport {
  width = 1280;
  height: number;
  scale: number;
  readonly live = new Set<EventListenerOrEventListenerObject>();

  constructor(height: number, scale = 1) {
    this.height = height;
    this.scale = scale;
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (type === 'resize' && listener !== null) this.live.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (type === 'resize' && listener !== null) this.live.delete(listener);
  }

  dispatchEvent(): boolean {
    return true;
  }

  resizeTo(height: number): void {
    this.height = height;
    const event = new Event('resize');
    for (const listener of [...this.live]) {
      if (typeof listener === 'function') listener.call(this, event);
      else listener.handleEvent(event);
    }
  }
}

const ORIGINAL_INNER_HEIGHT = window.innerHeight;

function setInnerHeight(height: number): void {
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

function installVisualViewport(height: number, scale = 1): FakeVisualViewport {
  const viewport = new FakeVisualViewport(height, scale);
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
  return viewport;
}

// Horcher an Fenster und Dokument für Größe, Fokus, Zeiger und Rückkehr aus dem Hintergrund, in der
// Reihenfolge ihres An- und Abmeldens nachgespielt: welche gerade angemeldet sind.
const WATCHED_TYPES = [
  'resize',
  'focusin',
  'focusout',
  'pointerdown',
  'pointerup',
  'pointercancel',
  'click',
  'visibilitychange',
  'pageshow',
  'blur',
] as const;

interface ListenerLedger {
  liveCount(): number;
}

// Phase eines Horchers aus dem dritten Argument von add-/removeEventListener.
function captureOf(options: unknown): boolean {
  if (typeof options === 'boolean') return options;
  if (typeof options === 'object' && options !== null && 'capture' in options) {
    return options.capture === true;
  }
  return false;
}

function watchListeners(): ListenerLedger {
  const targets = [window, document] as const;
  const spies = targets.map((target) => ({
    target,
    add: vi.spyOn(target, 'addEventListener'),
    remove: vi.spyOn(target, 'removeEventListener'),
  }));
  return {
    liveCount() {
      let count = 0;
      for (const { add, remove } of spies) {
        const steps: {
          order: number;
          kind: 'add' | 'remove';
          type: unknown;
          listener: unknown;
          capture: boolean;
        }[] = [];
        add.mock.calls.forEach(([type, listener, options], index) => {
          steps.push({
            order: add.mock.invocationCallOrder[index] ?? 0,
            kind: 'add',
            type,
            listener,
            capture: captureOf(options),
          });
        });
        remove.mock.calls.forEach(([type, listener, options], index) => {
          steps.push({
            order: remove.mock.invocationCallOrder[index] ?? 0,
            kind: 'remove',
            type,
            listener,
            capture: captureOf(options),
          });
        });
        steps.sort((a, b) => a.order - b.order);
        // Wie der Browser: ein Horcher ist je Typ und Phase (capture) angemeldet; ein Abmelden mit
        // anderer Phase lässt ihn stehen.
        const live = new Map<string, Set<unknown>>();
        for (const step of steps) {
          if (!WATCHED_TYPES.some((type) => type === step.type)) continue;
          const key = `${String(step.type)}|${String(step.capture)}`;
          const set = live.get(key) ?? new Set<unknown>();
          if (step.kind === 'add') set.add(step.listener);
          else set.delete(step.listener);
          live.set(key, set);
        }
        for (const set of live.values()) count += set.size;
      }
      return count;
    },
  };
}

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Tastatur (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0d1d0d1d-0d1d-4d1d-8d1d-000000002302', name: 'groß', price_cents: 1150 },
          ],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const ordersApi: OrdersApi = {
  async listOrders(view): Promise<ListOrdersResult> {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        }
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
  },
  async advanceOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async cancelOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  async acknowledgeOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async getOrderDetail(): Promise<GetOrderDetailResult> {
    return { status: 'not_found' };
  },
};

const dayOrdersApi: DayOrdersApi = {
  async listDayOrders() {
    return { status: 'error' };
  },
};

const newOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'ok', menu: MENU };
  },
  async getDeliveryPlaces() {
    return { status: 'ok', places: [], incompleteCount: 0 };
  },
  async searchMenu() {
    return { status: 'ok', suggestions: [] };
  },
  async searchStreets() {
    return { status: 'ok', suggestions: [] };
  },
  async previewOrder() {
    // Nie beantwortet: hier zählt nur die Hülle.
    return new Promise(() => undefined);
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

// Gibt das äußerste Element der Hülle zurück (`.app-shell`).
function renderShell(): HTMLElement {
  const { container } = render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  const shell = container.firstElementChild;
  if (!(shell instanceof HTMLElement)) throw new Error('Hülle nicht gerendert');
  return shell;
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

async function newOrderReady(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: 'Neue Bestellung' });
  await screen.findByRole('group', { name: 'Kategorie' });
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', { name: SEARCH_LABEL });
}

function phoneBox(): HTMLElement {
  return screen.getByRole('textbox', { name: /^Rufnummer/ });
}

function nextButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Weiter/ });
}

function navBar(): HTMLElement | null {
  return screen.queryByRole('navigation', { name: 'Ansichten', hidden: true });
}

// Erst nach dem Laden auf die gefälschte Uhr: `findBy…` wartet mit der echten.
function fakeTimers(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function focus(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
}

function blur(element: HTMLElement): void {
  act(() => {
    element.blur();
  });
}

// `/neu` direkt geöffnet: Fokus auf der Seitenüberschrift, kein Feld fokussiert.
async function openNewOrderDirectly(): Promise<HTMLElement> {
  window.history.replaceState(null, '', '/neu');
  const shell = renderShell();
  await newOrderReady();
  fakeTimers();
  return shell;
}

// Über den Kopfknopf „Abholung“: der Fokus geht ins Suchfeld, der Zettel zeigt die Rufnummer.
async function openPickupFromOverview(): Promise<HTMLElement> {
  const shell = renderShell();
  await overviewReady();
  fireEvent.click(headButton('Abholung'));
  await newOrderReady();
  fakeTimers();
  return shell;
}

let extraField: HTMLInputElement | null = null;

beforeEach(() => {
  setInnerHeight(755);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  extraField?.remove();
  extraField = null;
  Reflect.deleteProperty(window, 'visualViewport');
  Reflect.deleteProperty(document, 'visibilityState');
  setInnerHeight(ORIGINAL_INNER_HEIGHT);
  window.history.replaceState(null, '', '/');
});

describe('Shell: Modus „Tastatur offen“ setzen', () => {
  it('setzt kb-open sofort, wenn das Suchfeld bei 400 px sichtbarer Höhe den Fokus bekommt', async () => {
    installVisualViewport(400);
    setInnerHeight(400);
    const shell = await openNewOrderDirectly();
    expect(shell.classList.contains(KB_OPEN)).toBe(false);

    focus(searchBox());

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('setzt kb-open auch, wenn eine Kopftaste den Fokus ins Suchfeld legt', async () => {
    installVisualViewport(400);
    setInnerHeight(400);
    const shell = await openPickupFromOverview();

    expect(document.activeElement).toBe(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('misst die Höhe am visualViewport, nicht an innerHeight', async () => {
    installVisualViewport(400);
    setInnerHeight(755);
    const shell = await openNewOrderDirectly();

    focus(searchBox());

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('nimmt ohne visualViewport innerHeight', async () => {
    setInnerHeight(400);
    const shell = await openNewOrderDirectly();

    focus(searchBox());

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('setzt kb-open, wenn die Tastatur nach dem Fokus die sichtbare Fläche verkleinert', async () => {
    const viewport = installVisualViewport(755);
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(false);

    act(() => {
      viewport.resizeTo(400);
    });

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('setzt kb-open bei einer Größenänderung des Fensters (ohne visualViewport)', async () => {
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(false);

    act(() => {
      setInnerHeight(400);
      window.dispatchEvent(new Event('resize'));
    });

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('prüft 120 ms nach dem Fokus noch einmal, auch ohne Meldung einer Größenänderung', async () => {
    const viewport = installVisualViewport(755);
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(false);

    // Die Tastatur ist aufgegangen, ohne dass ein `resize` kam.
    viewport.height = 400;
    advance(120);

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });
});

describe('Shell: kein Modus „Tastatur offen“', () => {
  it('ohne Fokus in einem Feld (Seitenüberschrift fokussiert) bei 400 px', async () => {
    installVisualViewport(400);
    setInnerHeight(400);
    const shell = await openNewOrderDirectly();
    advance(120);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('wenn ein Knopf den Fokus hat (Bestellart) bei 400 px', async () => {
    installVisualViewport(400);
    setInnerHeight(400);
    const shell = await openNewOrderDirectly();
    const typeButton = within(screen.getByRole('group', { name: 'Bestellart' })).getByRole(
      'button',
      { name: /Lieferung/ },
    );

    focus(typeButton);
    advance(120);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('bei genau 600 px sichtbarer Höhe', async () => {
    installVisualViewport(600);
    setInnerHeight(600);
    const shell = await openNewOrderDirectly();

    focus(searchBox());
    advance(120);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  for (const page of [
    { label: 'Übersicht', path: '/', ready: overviewReady },
    {
      label: '„Heute“',
      path: '/heute',
      ready: async () => {
        await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
      },
    },
  ]) {
    it(`auf der ${page.label}, auch mit fokussiertem Feld bei 400 px`, async () => {
      const viewport = installVisualViewport(400);
      setInnerHeight(400);
      window.history.replaceState(null, '', page.path);
      const shell = renderShell();
      await page.ready();
      fakeTimers();

      extraField = document.createElement('input');
      document.body.append(extraField);
      focus(extraField);
      act(() => {
        viewport.resizeTo(399);
      });
      advance(120);

      expect(shell.classList.contains(KB_OPEN)).toBe(false);
    });
  }
});

describe('Shell: Modus „Tastatur offen“ beenden', () => {
  it('nimmt kb-open weg, sobald die sichtbare Höhe wieder 600 px erreicht', async () => {
    const viewport = installVisualViewport(400);
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    act(() => {
      viewport.resizeTo(600);
    });

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('nimmt kb-open weg, wenn das Feld den Fokus verliert, sobald der Fokuswechsel abgeschlossen ist', async () => {
    installVisualViewport(400);
    const shell = await openNewOrderDirectly();
    const box = searchBox();
    focus(box);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    blur(box);
    advance(0);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('bleibt beim Wechsel vom Suchfeld in die Rufnummer durchgehend gesetzt (kein Flackern)', async () => {
    installVisualViewport(400);
    const shell = await openPickupFromOverview();
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    let dropped = false;
    const observer = new MutationObserver(() => {
      if (!shell.classList.contains(KB_OPEN)) dropped = true;
    });
    observer.observe(shell, { attributes: true, attributeFilter: ['class'] });
    try {
      focus(phoneBox());
      expect(shell.classList.contains(KB_OPEN)).toBe(true);
      advance(0);
      expect(shell.classList.contains(KB_OPEN)).toBe(true);
      advance(120);
      // Ausstehende Meldungen des Beobachters abholen, bevor ausgewertet wird.
      await act(async () => {
        await Promise.resolve();
      });
    } finally {
      observer.disconnect();
    }

    expect(dropped, 'kb-open fiel zwischendurch weg').toBe(false);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('räumt beim Wechsel weg von „Neue Bestellung“ Klasse und Horcher ab', async () => {
    const viewport = installVisualViewport(400);
    const ledger = watchListeners();
    const shell = renderShell();
    await overviewReady();
    const before = ledger.liveCount();
    expect(viewport.live.size).toBe(0);

    fireEvent.click(headButton('Abholung'));
    await newOrderReady();
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    // Offene Nachprüfungen hinterlassen: nach dem Fokus (120 ms) und nach einem Loslassen ohne Klick.
    fakeTimers();
    const next = nextButton();
    fireEvent.pointerDown(next);
    focus(next);
    fireEvent.pointerUp(next);
    focus(searchBox());
    expect(vi.getTimerCount(), 'offene Nachprüfungen vor dem Wechsel').toBeGreaterThan(0);

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    // Der Wechsel ist mit `act` gezeichnet und aufgeräumt; geprüft wird, bevor die gefälschte Uhr endet.
    expect(shell.classList.contains(KB_OPEN)).toBe(false);
    expect(viewport.live.size, 'Horcher am visualViewport').toBe(0);
    expect(ledger.liveCount(), 'Horcher für Größe, Fokus, Zeiger und Rückkehr').toBe(before);
    expect(vi.getTimerCount(), 'keine offenen Nachprüfungen nach dem Wechsel').toBe(0);

    vi.useRealTimers();
    await overviewReady();

    // Auf der Übersicht ändert weder ein Feld mit Fokus noch eine Größenänderung etwas.
    fakeTimers();
    extraField = document.createElement('input');
    document.body.append(extraField);
    focus(extraField);
    act(() => {
      viewport.resizeTo(399);
    });
    advance(120);
    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });
});

describe('Shell: Leiste „Ansichten“ im Modus „Tastatur offen“', () => {
  it('nimmt die Leiste aus dem Baum, solange der Modus gilt, und bringt sie danach zurück', async () => {
    const viewport = installVisualViewport(755);
    const shell = await openNewOrderDirectly();
    expect(navBar()).not.toBeNull();

    focus(searchBox());
    act(() => {
      viewport.resizeTo(400);
    });
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    expect(navBar(), 'Leiste nicht im Baum').toBeNull();

    act(() => {
      viewport.resizeTo(755);
    });
    expect(shell.classList.contains(KB_OPEN)).toBe(false);
    expect(navBar(), 'Leiste wieder da').not.toBeNull();
  });
});

// Ein Tipp auf einen Knopf nimmt dem Feld den Fokus. Solange der Finger unten ist, bleibt der Modus
// stehen, damit der Knopf nicht unter dem Finger wegspringt; bewertet wird erst nach dem Klick, nach
// einem abgebrochenen Druck sofort, nach einem Loslassen ohne Klick spätestens nach 300 ms.
const RELEASE_WITHOUT_CLICK_MS = 300;

// Modus an: Suchfeld fokussiert bei 400 px.
async function keyboardOpenOnSearch(): Promise<HTMLElement> {
  installVisualViewport(400);
  const shell = await openNewOrderDirectly();
  focus(searchBox());
  expect(shell.classList.contains(KB_OPEN)).toBe(true);
  return shell;
}

// Finger auf „Weiter“: der Knopf bekommt den Fokus, das Suchfeld verliert ihn.
function pressNext(): HTMLElement {
  const next = nextButton();
  fireEvent.pointerDown(next);
  focus(next);
  return next;
}

describe('Shell: Modus „Tastatur offen“ während eines Tipps', () => {
  it('bleibt stehen, solange der Finger nach dem Fokuswechsel auf den Knopf unten ist', async () => {
    const shell = await keyboardOpenOnSearch();

    pressNext();
    advance(0);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    advance(120);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it('endet nach dem Klick, sobald der Fokuswechsel abgeschlossen ist', async () => {
    const shell = await keyboardOpenOnSearch();
    const next = pressNext();
    fireEvent.pointerUp(next);

    fireEvent.click(next);
    advance(0);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('endet nach einem abgebrochenen Druck ohne Klick', async () => {
    const shell = await keyboardOpenOnSearch();
    const next = pressNext();

    fireEvent.pointerCancel(next);
    advance(0);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('endet nach einem Loslassen ohne Klick erst nach 300 ms', async () => {
    const shell = await keyboardOpenOnSearch();
    const next = pressNext();

    fireEvent.pointerUp(next);
    advance(RELEASE_WITHOUT_CLICK_MS - 1);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    advance(1);
    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('Doppeltipp: der Rückfall des ersten Drucks gibt den zweiten nicht frei', async () => {
    const shell = await keyboardOpenOnSearch();
    const next = pressNext();
    fireEvent.pointerUp(next);
    advance(200);

    fireEvent.pointerDown(next);
    advance(100);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    advance(1_000);
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });
});

describe('Shell: sichtbare Höhe beim Zoomen und bei unbrauchbaren Werten', () => {
  it('Zwei-Finger-Zoom (503 px bei Faktor 1,5) ist keine Tastatur', async () => {
    installVisualViewport(503, 1.5);
    const shell = await openNewOrderDirectly();

    focus(searchBox());
    advance(120);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('400 px bei Faktor 1 ist eine offene Tastatur', async () => {
    installVisualViewport(400, 1);
    const shell = await openNewOrderDirectly();

    focus(searchBox());

    expect(shell.classList.contains(KB_OPEN)).toBe(true);
  });

  it.each([
    { label: '0', height: 0 },
    { label: 'NaN', height: Number.NaN },
    { label: 'unendlich', height: Number.POSITIVE_INFINITY },
  ])(
    'Höhe $label aus visualViewport: zählt innerHeight (755 px), kein Modus',
    async ({ height }) => {
      installVisualViewport(height, 1);
      setInnerHeight(755);
      const shell = await openNewOrderDirectly();

      focus(searchBox());
      advance(120);

      expect(shell.classList.contains(KB_OPEN)).toBe(false);
    },
  );
});

describe('Shell: Modus „Tastatur offen“ nach der Rückkehr aus dem Hintergrund', () => {
  it('Fenster verliert den Fokus mitten im Tipp: der Finger gilt als losgelassen', async () => {
    const shell = await keyboardOpenOnSearch();
    const next = pressNext();
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    act(() => {
      next.blur();
    });
    advance(0);

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('Seite wird wieder sichtbar: bewertet die Höhe neu, auch ohne Meldung einer Größenänderung', async () => {
    installVisualViewport(400);
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    const viewport = window.visualViewport;
    if (!(viewport instanceof FakeVisualViewport)) throw new Error('keine Attrappe');

    // Im Hintergrund ging die Tastatur zu, ohne dass ein `resize` ankam.
    viewport.height = 755;
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });

  it('Seite kommt aus dem Verlauf zurück (pageshow): bewertet die Höhe neu', async () => {
    installVisualViewport(400);
    const shell = await openNewOrderDirectly();
    focus(searchBox());
    expect(shell.classList.contains(KB_OPEN)).toBe(true);
    const viewport = window.visualViewport;
    if (!(viewport instanceof FakeVisualViewport)) throw new Error('keine Attrappe');

    viewport.height = 755;
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });

    expect(shell.classList.contains(KB_OPEN)).toBe(false);
  });
});

describe('Shell: Fokus nach dem Verwerfen bei offener Tastatur', () => {
  it('leere Eingabe verworfen: der Umschalter der verbliebenen Eingabe bekommt den Fokus erst, wenn der Modus vorbei ist', async () => {
    const viewport = installVisualViewport(755);
    const shell = renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await newOrderReady();
    // Die erste Eingabe bekommt Inhalt, sonst würde „+ Neue Bestellung“ sie weiterverwenden.
    fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß/ }));
    fireEvent.click(
      within(screen.getByRole('banner')).getByRole('button', { name: /^Neue Bestellung$/ }),
    );
    await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    const draftsGroup = () => screen.getByRole('group', { name: 'Offene Eingaben' });
    expect(within(draftsGroup()).getAllByRole('button')).toHaveLength(2);

    fakeTimers();
    act(() => {
      viewport.resizeTo(400);
    });
    expect(shell.classList.contains(KB_OPEN)).toBe(true);

    // Wann bekommt ein Umschalter der Kopfleiste den Fokus — noch im Modus (Kopf verborgen) oder danach?
    const modeWhenSwitcherFocused: boolean[] = [];
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[role="group"][aria-label="Offene Eingaben"]') === null) return;
      modeWhenSwitcherFocused.push(shell.classList.contains(KB_OPEN));
    };
    document.addEventListener('focusin', onFocusIn);
    try {
      const discard = screen.getByRole('button', { name: 'Eingabe verwerfen' });
      fireEvent.pointerDown(discard);
      focus(discard);
      fireEvent.pointerUp(discard);
      fireEvent.click(discard);
      advance(0);
      advance(120);
    } finally {
      document.removeEventListener('focusin', onFocusIn);
    }

    const remaining = within(draftsGroup()).getAllByRole('button');
    expect(remaining).toHaveLength(1);
    expect(shell.classList.contains(KB_OPEN), 'Modus vorbei').toBe(false);
    expect(document.activeElement, 'Fokus auf dem Umschalter der verbliebenen Eingabe').toBe(
      remaining[0],
    );
    expect(modeWhenSwitcherFocused, 'Fokus erst nach dem Ende des Modus gesetzt').toEqual([false]);
  });
});
