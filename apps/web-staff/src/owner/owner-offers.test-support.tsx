import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type {
  CreateOfferBody,
  MenuMaintenance,
  OrderingMenu,
  OrderingMenuItem,
  OwnerOffer,
  OwnerOffersResponse,
  UpdateOfferBody,
} from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { MaintenanceResult } from '../api/owner-menu';
import type { GetOffersResult, OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerOffers, type OfferMenuApi } from './OwnerOffers';

// Gemeinsame Testdaten und Helfer der Seite „Angebote“: erfundene Angebote einer erfundenen Pizzeria, API
// hereingereicht, Uhr fest. Wichtig: `fakeApi().getOffers` spielt eigene Erfolge ein — was Anlegen und Ändern mit
// Erfolg beantwortet haben, steht in jeder späteren Lesung, wie auf dem Server. Tests zu „eine Wiederholung schreibt
// nicht“ oder „ein anderes Gerät ändert nach meinem Speichern“ müssen `getOffers` deshalb selbst ersetzen.

export const TZ = 'Europe/Berlin';
export const NOW = new Date('2026-10-06T10:00:00.000Z');

export const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
export const SIZE_28 = '0c0c0c0c-0c0c-4c0c-8c0c-000000000028';
export const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
export const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
export const dish = (n: string) => `0b0b0b0b-0b0b-4b0b-8b0b-${n.padStart(12, '0')}`;

export const PIZZATAG = '44444444-4444-4444-8444-000000000001';
export const NUDELTAG = '44444444-4444-4444-8444-000000000002';
export const SCHNITZELTAG = '44444444-4444-4444-8444-000000000003';
export const FAMILIENTAG = '44444444-4444-4444-8444-000000000004';

export const ref = (id: string, name: string, archived = false) => ({ id, name, archived });
export const include = (
  n: string,
  number: string | null,
  name: string,
  size: string | null = null,
) => ({
  item: { id: dish(n), name, item_number: number, archived: false },
  size: size === null ? null : ref(size === 'klein' ? SMALL : LARGE, size),
  role: 'include' as const,
});

export const PIZZATAG_OFFER: OwnerOffer = {
  id: PIZZATAG,
  name: 'Pizzatag (erfunden)',
  price_cents: 600,
  weekdays: [1],
  holidays: false,
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'category', category: ref(PIZZA, 'Pizza'), size: ref(SIZE_28, '28 cm') },
  entries: [
    {
      item: { id: dish('21'), name: 'Pizza Tonno', item_number: '21', archived: false },
      size: null,
      role: 'exclude',
    },
    {
      item: { id: dish('10'), name: 'Pizza Rustica', item_number: '10', archived: false },
      size: null,
      role: 'exclude',
    },
  ],
  matched_item_count: 12,
  not_cheaper_items: [],
  applies_today: true,
};

export const NUDELTAG_OFFER: OwnerOffer = {
  id: NUDELTAG,
  name: 'Nudeltag (erfunden)',
  price_cents: 890,
  weekdays: [2],
  holidays: false,
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'items' },
  entries: [
    include('133', '133', 'Penne Arrabbiata'),
    include('125', '125', 'Spaghetti Napoli'),
    include('126', '126', 'Spaghetti Bolognese'),
    include('127', '127', 'Tagliatelle Panna'),
  ],
  matched_item_count: 4,
  not_cheaper_items: [{ id: dish('127'), item_number: '127', name: 'Tagliatelle Panna' }],
  applies_today: true,
};

export const SCHNITZELTAG_OFFER: OwnerOffer = {
  id: SCHNITZELTAG,
  name: 'Schnitzeltag (erfunden)',
  price_cents: 990,
  weekdays: [5, 1, 3],
  holidays: false,
  order_types: ['takeaway', 'pickup'],
  active: false,
  selection: { mode: 'items' },
  entries: [
    include('64', null, 'Kinderschnitzel'),
    include('61', '61', 'Schnitzel Wiener Art', 'klein'),
    include('61', '61', 'Schnitzel Wiener Art', 'groß'),
  ],
  matched_item_count: 2,
  not_cheaper_items: [],
  applies_today: true,
};

export const FAMILIENTAG_OFFER: OwnerOffer = {
  id: FAMILIENTAG,
  name: 'Familientag (erfunden)',
  price_cents: 990,
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  holidays: false,
  order_types: ['delivery'],
  active: false,
  selection: { mode: 'category', category: ref(PIZZA, 'Pizza'), size: null },
  entries: [],
  matched_item_count: 12,
  // Ein Gericht der Kategorie, das in keinem Eintrag steht: Nummer und Name kommen vom Server.
  not_cheaper_items: [{ id: dish('23'), item_number: '23', name: 'Pizza Funghi (erfunden)' }],
  applies_today: true,
};

// Reihenfolge wie vom Server: nach Name.
export const READ: OwnerOffersResponse = {
  offers: [FAMILIENTAG_OFFER, NUDELTAG_OFFER, PIZZATAG_OFFER, SCHNITZELTAG_OFFER],
  upcoming_holidays: [],
  incomplete: [],
};

// Derselbe Stand, Pizzatag ausgeschaltet.
export const READ_PIZZATAG_OFF: OwnerOffersResponse = {
  ...READ,
  offers: READ.offers.map((offer) => (offer.id === PIZZATAG ? { ...offer, active: false } : offer)),
};

export const SWITCH_OFF = 'Ausschalten: Pizzatag (erfunden)';

export const NEW_OFFER = '44444444-4444-4444-8444-000000000009';
export const NEW_HOLIDAY = '55555555-5555-4555-8555-000000000009';

export type Api = { [K in keyof OwnerOffersApi]: ReturnType<typeof vi.fn<OwnerOffersApi[K]>> };

// Die Lesungen kommen der Reihe nach, die letzte wiederholt sich. Was Anlegen und Ändern mit Erfolg beantwortet
// haben, steht in jeder späteren Lesung darin — wie auf dem Server. Wer das nicht will, ersetzt `getOffers`.
export function fakeApi(...reads: GetOffersResult[]): Api {
  const answers = reads.length === 0 ? [{ status: 'ok', offers: READ } as const] : reads;
  let calls = 0;
  const api: Api = {
    getOffers: vi.fn<OwnerOffersApi['getOffers']>(() => {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      return Promise.resolve(answer === undefined ? { status: 'failed' } : withWrites(answer, api));
    }),
    setActive: vi.fn<OwnerOffersApi['setActive']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    create: vi.fn<OwnerOffersApi['create']>(() =>
      Promise.resolve({ status: 'ok', offerId: NEW_OFFER }),
    ),
    update: vi.fn<OwnerOffersApi['update']>(() => Promise.resolve({ status: 'ok', changed: true })),
    archive: vi.fn<OwnerOffersApi['archive']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    addHoliday: vi.fn<OwnerOffersApi['addHoliday']>(() =>
      Promise.resolve({ status: 'ok', holidayId: NEW_HOLIDAY }),
    ),
    removeHoliday: vi.fn<OwnerOffersApi['removeHoliday']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    getCombos: vi.fn<OwnerOffersApi['getCombos']>(() =>
      Promise.resolve({ status: 'ok', combos: { combos: [], unreadable: [] } }),
    ),
    createCombo: vi.fn<OwnerOffersApi['createCombo']>(() =>
      Promise.resolve({ status: 'ok', offerId: NEW_OFFER }),
    ),
    updateCombo: vi.fn<OwnerOffersApi['updateCombo']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    comboToppings: vi.fn<OwnerOffersApi['comboToppings']>(() =>
      Promise.resolve({ status: 'ok', toppings: [] }),
    ),
  };
  return api;
}

// --- Karte für die Auswahl der Gerichte ---------------------------------------------------------------------------
// Pizza mit zwei Größen (Nr. 26 nur in 32 cm bepreist), Pasta ohne Größen, Schnitzel mit klein/groß (das
// Kinderschnitzel ohne Nummer, nur klein). Welche Größe ein Preis ist, nennt die Pflege-Lesung; die Karte kennt nur
// Preise.

export const PASTA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
export const SCHNITZEL = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
export const SIZE_32 = '0c0c0c0c-0c0c-4c0c-8c0c-000000000032';
const variantId = (n: string, index: number) =>
  `0d0d0d0d-0d0d-4d0d-8d0d-${`${n}0${index}`.padStart(12, '0')}`;

type Price = readonly [sizeId: string | null, name: string, cents: number];

interface DishSpec {
  readonly n: string;
  readonly number: string | null;
  readonly name: string;
  readonly prices: readonly Price[];
}

function menuItem(spec: DishSpec): OrderingMenuItem {
  return {
    id: dish(spec.n),
    name: spec.name,
    item_number: spec.number,
    available: true,
    variants: spec.prices.map(([, name, cents], index) => ({
      id: variantId(spec.n, index),
      name,
      price_cents: cents,
    })),
    options: [],
    ingredients: [],
    choice_groups: [],
  };
}

const sized = (n: string, number: string, name: string, prices: readonly Price[]): DishSpec => ({
  n,
  number,
  name,
  prices,
});

const PIZZAS: readonly DishSpec[] = [
  sized('23', '23', 'Pizza Funghi', [
    [SIZE_28, '28 cm', 850],
    [SIZE_32, '32 cm', 1150],
  ]),
  sized('10', '10', 'Pizza Rustica', [
    [SIZE_28, '28 cm', 900],
    [SIZE_32, '32 cm', 1200],
  ]),
  sized('21', '21', 'Pizza Tonno', [
    [SIZE_28, '28 cm', 900],
    [SIZE_32, '32 cm', 1200],
  ]),
  sized('26', '26', 'Pizza Quattro Formaggi', [[SIZE_32, '32 cm', 1300]]),
];
const PASTAS: readonly DishSpec[] = [
  sized('125', '125', 'Spaghetti Napoli', [[null, '', 950]]),
  sized('126', '126', 'Spaghetti Bolognese', [[null, '', 990]]),
  sized('127', '127', 'Tagliatelle Panna', [[null, '', 890]]),
  sized('133', '133', 'Penne Arrabbiata', [[null, '', 920]]),
];
const SCHNITZELS: readonly DishSpec[] = [
  sized('61', '61', 'Schnitzel Wiener Art', [
    [SMALL, 'klein', 990],
    [LARGE, 'groß', 1290],
  ]),
  { n: '64', number: null, name: 'Kinderschnitzel', prices: [[SMALL, 'klein', 790]] },
];

export const MENU: OrderingMenu = {
  categories: [
    { id: PIZZA, name: 'Pizza', items: PIZZAS.map(menuItem) },
    { id: PASTA, name: 'Pasta', items: PASTAS.map(menuItem) },
    { id: SCHNITZEL, name: 'Schnitzel', items: SCHNITZELS.map(menuItem) },
  ],
  incomplete: [],
};

export const MAINTENANCE: MenuMaintenance = {
  categories: [
    {
      id: PIZZA,
      name: 'Pizza',
      sizes: [
        { id: SIZE_28, name: '28 cm' },
        { id: SIZE_32, name: '32 cm' },
      ],
    },
    { id: PASTA, name: 'Pasta', sizes: [] },
    {
      id: SCHNITZEL,
      name: 'Schnitzel',
      sizes: [
        { id: SMALL, name: 'klein' },
        { id: LARGE, name: 'groß' },
      ],
    },
  ],
  archived: [],
  items: [...PIZZAS, ...PASTAS, ...SCHNITZELS].map((spec) => ({
    id: dish(spec.n),
    tax_rate: 'reduced',
    allergens: [],
    removed_options: [],
    sizes: spec.prices.flatMap(([sizeId], index) =>
      sizeId === null ? [] : [{ variant_id: variantId(spec.n, index), size_id: sizeId }],
    ),
  })),
};

export type MenuApi = { [K in keyof OfferMenuApi]: ReturnType<typeof vi.fn<OfferMenuApi[K]>> };

export function fakeMenuApi(
  menu: GetMenuResult = { status: 'ok', menu: MENU },
  maintenance: MaintenanceResult = { status: 'ok', maintenance: MAINTENANCE },
): MenuApi {
  return {
    getMenu: vi.fn<OfferMenuApi['getMenu']>(() => Promise.resolve(menu)),
    getMaintenance: vi.fn<OfferMenuApi['getMaintenance']>(() => Promise.resolve(maintenance)),
  };
}

// Ein Versprechen, das der Test selbst einlöst: für Antworten, die erst später kommen.
export function deferred<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

export function renderOffers(
  api: Api,
  {
    connection = 'online',
    menuApi = fakeMenuApi(),
    // Die Wartezeit vor einer Wiederholung: ohne Angabe sofort vorbei, aber gezählt.
    wait = vi.fn<Wait>(() => Promise.resolve()),
    // Was die App um die Seite legt, etwa den Betreiber-Zugriff.
    frame = (page) => page,
  }: {
    readonly connection?: ConnectionStatus;
    readonly menuApi?: MenuApi;
    readonly wait?: ReturnType<typeof vi.fn<Wait>>;
    readonly frame?: (page: ReactNode) => ReactNode;
  } = {},
) {
  const onShowOverview = vi.fn();
  const onSessionExpired = vi.fn();
  const onSheetChange = vi.fn();
  // Ob die Seite ein Neuladen der App aufhält (offene Eingabe, laufendes Speichern).
  const holds = createWorkHolds();
  const view = (status: ConnectionStatus) =>
    frame(
      <WorkHoldsProvider value={holds}>
        <OwnerOffers
          api={api}
          menuApi={menuApi}
          connection={status}
          timezone={TZ}
          now={() => NOW}
          wait={wait}
          onSessionExpired={onSessionExpired}
          onShowOverview={onShowOverview}
          onSheetChange={onSheetChange}
        />
      </WorkHoldsProvider>,
    );
  const { rerender, unmount } = render(view(connection));
  return {
    onShowOverview,
    onSessionExpired,
    onSheetChange,
    wait,
    menuApi,
    holds,
    setConnection: (status: ConnectionStatus) => rerender(view(status)),
    // Verbindung kurz weg und zurück: Die Seite lädt dann von selbst neu.
    reconnect: () => {
      rerender(view('offline'));
      rerender(view('online'));
    },
    unmount,
  };
}

export async function pressSwitchOff(): Promise<HTMLElement> {
  await card('Pizzatag (erfunden)');
  const button = screen.getByRole('button', { name: SWITCH_OFF });
  button.focus();
  fireEvent.click(button);
  return button;
}

// Das Eingabefeld hinter einem Element, ohne Cast: Fehlt es, scheitert der Test hier mit klarer Meldung.
export function asInput(element: HTMLElement): HTMLInputElement {
  if (!(element instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return element;
}

export function readOf(
  offers: readonly OwnerOffer[],
  incomplete: OwnerOffersResponse['incomplete'] = [],
  upcoming: OwnerOffersResponse['upcoming_holidays'] = [],
) {
  return { status: 'ok', offers: { offers, upcoming_holidays: upcoming, incomplete } } as const;
}

// Das Euro-Format trennt mit einem geschützten Leerzeichen.
export function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/ /g, ' ') ?? '';
}

export async function card(name: string): Promise<HTMLElement> {
  const title = await screen.findByRole('heading', { level: 3, name });
  const li = title.closest('li');
  if (li === null) throw new Error(`card ${name} missing`);
  return li;
}

export function valueOf(scope: HTMLElement, label: string): string {
  return text(within(scope).getByText(label, { selector: 'dt' }).nextElementSibling);
}

export function stateOf(scope: HTMLElement): string {
  return text(scope.querySelector('.ocard__state'));
}

export function said(): string {
  return text(document.querySelector('.owner-page > p.visually-hidden[role="status"]'));
}

// Was eine Karte an bleibenden Fehler-Hinweisen trägt.
export function errorsOf(scope: HTMLElement): string[] {
  return [...scope.querySelectorAll('.note--error')].map((note) => text(note));
}

export function toastText(): string {
  return text(document.querySelector('.toast'));
}

// --- Blatt -------------------------------------------------------------------------------------------------------

// Was das offene Blatt zuletzt angesagt hat (eigene Live-Region im Dialog: `aria-modal` schirmt die der Seite ab).
export function sheetSaid(): string {
  return text(document.querySelector('[role="dialog"] p.visually-hidden[role="status"]'));
}

export async function openNew(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Neues Angebot' }));
  return screen.getByRole('dialog', { name: 'Neues Angebot' });
}

export async function openEdit(name: string): Promise<HTMLElement> {
  const scope = await card(name);
  fireEvent.click(within(scope).getByRole('button', { name: `Bearbeiten: ${name}` }));
  return screen.getByRole('dialog', { name });
}

export function type(scope: HTMLElement, label: string, value: string): HTMLElement {
  const field = within(scope).getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  return field;
}

export function press(scope: HTMLElement, name: string | RegExp): HTMLElement {
  const button = within(scope).getByRole('button', { name });
  fireEvent.click(button);
  return button;
}

export function pick(scope: HTMLElement, name: string | RegExp): HTMLElement {
  const radio = within(scope).getByRole('radio', { name });
  fireEvent.click(radio);
  return radio;
}

// Name, Preis und Montag; die Bestellarten stehen schon auf allen dreien.
export function fillBasics(scope: HTMLElement, name = 'Pizzatag (erfunden)'): void {
  type(scope, 'Name', name);
  type(scope, 'Preis je Gericht in €', '6,00');
  press(scope, 'Montag');
}

export function search(scope: HTMLElement, query: string): HTMLElement {
  const box = within(scope).getByRole('searchbox');
  fireEvent.change(box, { target: { value: query } });
  return box;
}

// Der Fehler über „Speichern“; er verschwindet, sobald der Inhaber etwas ändert.
export function formErrorOf(sheet: HTMLElement): string {
  return text(sheet.querySelector('[data-focus-key="offer-form-error"]'));
}

// Der bleibende Hinweis über „Speichern“ (Stand neu ausgerichtet, Eingabe nach unklarem Ausgang geändert).
export function noticeOf(sheet: HTMLElement): string {
  return text(sheet.querySelector('[data-focus-key="offer-notice"]'));
}

// Die Gruppe mit diesem Namen (Mehrfachwahl `group` oder Einfachwahl `radiogroup`).
export function group(scope: HTMLElement, name: string | RegExp): HTMLElement {
  return (
    within(scope).queryByRole('radiogroup', { name }) ?? within(scope).getByRole('group', { name })
  );
}

// --- Geschriebenes in späteren Lesungen ---------------------------------------------------------------------------

const DISHES = new Map([...PIZZAS, ...PASTAS, ...SCHNITZELS].map((spec) => [dish(spec.n), spec]));
const SIZE_NAMES = new Map<string, string>();
for (const category of MAINTENANCE.categories) {
  for (const size of category.sizes ?? []) SIZE_NAMES.set(size.id, size.name);
}

type Entry = OwnerOffer['entries'][number];

function entryOf(itemId: string, sizeId: string | null, role: Entry['role']): Entry {
  const spec = DISHES.get(itemId);
  return {
    item: {
      id: itemId,
      name: spec?.name ?? 'Gericht',
      item_number: spec?.number ?? null,
      archived: false,
    },
    size: sizeId === null ? null : ref(sizeId, SIZE_NAMES.get(sizeId) ?? 'Größe'),
    role,
  };
}

const sameEntry = (entry: Entry, itemId: string, sizeId: string | null, role: Entry['role']) =>
  entry.role === role && entry.item.id === itemId && (entry.size?.id ?? null) === sizeId;

function patched(offer: OwnerOffer, body: UpdateOfferBody): OwnerOffer {
  let entries = offer.entries;
  for (const add of body.add_items ?? []) {
    if (!entries.some((e) => sameEntry(e, add.item_id, add.size_id, 'include'))) {
      entries = [...entries, entryOf(add.item_id, add.size_id, 'include')];
    }
  }
  for (const gone of body.remove_items ?? []) {
    entries = entries.filter((e) => !sameEntry(e, gone.item_id, gone.size_id, 'include'));
  }
  for (const id of body.add_excluded_item_ids ?? []) {
    if (!entries.some((e) => sameEntry(e, id, null, 'exclude'))) {
      entries = [...entries, entryOf(id, null, 'exclude')];
    }
  }
  const unexcluded = body.remove_excluded_item_ids ?? [];
  entries = entries.filter((e) => e.role !== 'exclude' || !unexcluded.includes(e.item.id));
  return {
    ...offer,
    name: body.name ?? offer.name,
    price_cents: body.price_cents ?? offer.price_cents,
    weekdays: body.weekdays ?? offer.weekdays,
    order_types: body.order_types ?? offer.order_types,
    entries,
  };
}

function createdOf(id: string, body: CreateOfferBody): OwnerOffer {
  const { selection } = body;
  const category =
    selection.mode === 'category'
      ? MENU.categories.find((c) => c.id === selection.category_id)
      : undefined;
  return {
    id,
    name: body.name,
    price_cents: body.price_cents,
    weekdays: body.weekdays,
    holidays: false,
    order_types: body.order_types,
    active: body.active,
    selection:
      selection.mode === 'items'
        ? { mode: 'items' }
        : {
            mode: 'category',
            category: ref(selection.category_id, category?.name ?? 'Kategorie'),
            size:
              selection.size_id === null
                ? null
                : ref(selection.size_id, SIZE_NAMES.get(selection.size_id) ?? 'Größe'),
          },
    entries:
      selection.mode === 'items'
        ? selection.items.map((entry) => entryOf(entry.item_id, entry.size_id, 'include'))
        : selection.excluded_item_ids.map((itemId) => entryOf(itemId, null, 'exclude')),
    matched_item_count: 0,
    not_cheaper_items: [],
    applies_today: true,
  };
}

function withWrites(answer: GetOffersResult, api: Api): GetOffersResult {
  if (answer.status !== 'ok') return answer;
  let offers = answer.offers.offers;
  api.update.mock.calls.forEach(([offerId, body], index) => {
    const settled = api.update.mock.settledResults[index];
    if (settled?.type !== 'fulfilled' || settled.value.status !== 'ok') return;
    offers = offers.map((offer) => (offer.id === offerId ? patched(offer, body) : offer));
  });
  api.create.mock.calls.forEach(([body], index) => {
    const settled = api.create.mock.settledResults[index];
    if (settled?.type !== 'fulfilled' || settled.value.status !== 'ok') return;
    const { offerId } = settled.value;
    if (!offers.some((offer) => offer.id === offerId))
      offers = [...offers, createdOf(offerId, body)];
  });
  return {
    status: 'ok',
    offers: { ...answer.offers, offers, upcoming_holidays: holidaysAfter(answer, api) },
  };
}

// Eingetragene und entfernte Feiertage stehen wie auf dem Server in jeder späteren Lesung.
function holidaysAfter(
  answer: Extract<GetOffersResult, { status: 'ok' }>,
  api: Api,
): OwnerOffersResponse['upcoming_holidays'] {
  let holidays = answer.offers.upcoming_holidays;
  api.addHoliday.mock.calls.forEach(([body], index) => {
    const settled = api.addHoliday.mock.settledResults[index];
    if (settled?.type !== 'fulfilled' || settled.value.status !== 'ok') return;
    const { holidayId } = settled.value;
    if (holidays.some((h) => h.id === holidayId)) return;
    holidays = [
      ...holidays,
      { id: holidayId, holiday_date: body.holiday_date, label: body.label ?? null },
    ];
  });
  api.removeHoliday.mock.calls.forEach(([holidayId], index) => {
    const settled = api.removeHoliday.mock.settledResults[index];
    if (settled?.type !== 'fulfilled' || settled.value.status !== 'ok') return;
    holidays = holidays.filter((h) => h.id !== holidayId);
  });
  return [...holidays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
}
