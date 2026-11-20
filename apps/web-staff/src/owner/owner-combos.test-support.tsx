import { fireEvent, screen, within } from '@testing-library/react';
import type { OwnerCombo, OwnerCombosResponse } from '@fluvo/schemas';
import type { GetCombosResult, OwnerOffersApi } from '../api/owner-offers';
import {
  dish,
  fakeApi,
  PIZZA,
  pick,
  press,
  readOf,
  ref,
  search,
  SIZE_32,
  type,
  type Api,
} from './owner-offers.test-support';

// Testdaten der Kombis auf der Seite „Angebote“ (ADR 0065, Nachtrag 2026-11-19): erfundene Kombis einer erfundenen
// Pizzeria auf der Karte aus owner-offers.test-support. Die Lesungen der Kombis kommen der Reihe nach, die letzte
// wiederholt sich; was ein Speichern bewirkt, steht als eigene Lesung im Test.

export const FAMILIENKOMBI = '88888888-8888-4888-8888-000000000001';
export const GROSSER_ABEND = '88888888-8888-4888-8888-000000000002';
export const PIZZA_ABEND = '88888888-8888-4888-8888-000000000003';
export const NEW_COMBO = '88888888-8888-4888-8888-000000000009';

const SIZE_32_REF = ref(SIZE_32, '32 cm');

export const PIZZA_TOPPINGS = [
  { key: 'champignons', name: 'Champignons' },
  { key: 'extra käse', name: 'Extra Käse' },
  { key: 'peperoni', name: 'Peperoni' },
] as const;

const entry = (
  n: string,
  number: string | null,
  name: string,
  role: 'include' | 'exclude',
  archived = false,
) => ({ item: { id: dish(n), name, item_number: number, archived }, size: null, role });

type Component = OwnerCombo['components'][number];

// Zwei große Pizzen ohne Nr. 21, je zwei Beläge inklusive.
export const PIZZA_PART: Component = {
  quantity: 2,
  included_topping_count: 2,
  selection: { mode: 'category', category: ref(PIZZA, 'Pizza'), size: SIZE_32_REF },
  entries: [entry('21', '21', 'Pizza Tonno', 'exclude')],
  matched_item_count: 3,
  included_toppings: [
    { name: 'extra käse', offered: true },
    { name: 'champignons', offered: true },
  ],
  available_toppings: PIZZA_TOPPINGS,
};

export const PASTA_PART: Component = {
  quantity: 1,
  included_topping_count: 0,
  selection: { mode: 'items' },
  entries: [entry('125', '125', 'Spaghetti Napoli', 'include')],
  matched_item_count: 1,
  included_toppings: [],
  available_toppings: [],
};

export const FAMILIENKOMBI_COMBO: OwnerCombo = {
  id: FAMILIENKOMBI,
  name: 'Familienkombi (erfunden)',
  price_cents: 2590,
  weekdays: [5, 6, 0],
  holidays: true,
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  components: [PIZZA_PART, PASTA_PART],
  cheapest_list_price_sum_cents: 3250,
  applies_today: false,
  warnings: [],
};

// Ausgeschaltet; ein Belag-Name fehlt, einer gibt es nicht mehr, ein Gericht ist von der Karte genommen.
export const GROSSER_ABEND_COMBO: OwnerCombo = {
  id: GROSSER_ABEND,
  name: 'Großer Abend (erfunden)',
  price_cents: 2990,
  weekdays: [5],
  holidays: false,
  order_types: ['delivery'],
  active: false,
  components: [
    {
      ...PIZZA_PART,
      included_topping_count: 4,
      included_toppings: [
        { name: 'extra käse', offered: true },
        { name: 'oliven', offered: false },
      ],
    },
    {
      ...PASTA_PART,
      entries: [entry('127', '127', 'Tagliatelle Panna', 'include', true)],
      matched_item_count: 0,
    },
  ],
  cheapest_list_price_sum_cents: null,
  applies_today: false,
  warnings: [
    { code: 'not_cheaper', component_index: null },
    { code: 'toppings_fewer_than_included', component_index: 0 },
    { code: 'topping_not_offered', component_index: 0 },
    { code: 'item_archived', component_index: 1 },
  ],
};

// Gilt heute, ist aber für die günstigste Wahl nicht günstiger als die Karte.
export const PIZZA_ABEND_COMBO: OwnerCombo = {
  id: PIZZA_ABEND,
  name: 'Pizza-Abend (erfunden)',
  price_cents: 2290,
  weekdays: [2],
  holidays: false,
  order_types: ['pickup'],
  active: true,
  components: [PIZZA_PART],
  cheapest_list_price_sum_cents: 2300,
  applies_today: true,
  warnings: [{ code: 'not_cheaper', component_index: null }],
};

export function comboRead(
  combos: readonly OwnerCombo[],
  unreadable: readonly string[] = [],
): GetCombosResult {
  const read: OwnerCombosResponse = { combos, unreadable };
  return { status: 'ok', combos: read };
}

// Beläge zur Auswahl wie auf dem Server: Die Pizzen haben Extras, alles andere nicht.
function toppingsOf(body: Parameters<OwnerOffersApi['comboToppings']>[0]) {
  const { selection } = body;
  const pizza = selection.mode === 'category' && selection.category_id === PIZZA;
  return Promise.resolve({ status: 'ok', toppings: pizza ? PIZZA_TOPPINGS : [] } as const);
}

// Tagespreise leer, die Kombis der Reihe nach.
export function comboApi(...reads: GetCombosResult[]): Api {
  const api = fakeApi(readOf([]));
  const answers = reads.length === 0 ? [comboRead([FAMILIENKOMBI_COMBO])] : reads;
  let calls = 0;
  api.getCombos.mockImplementation(() => {
    const answer = answers[Math.min(calls, answers.length - 1)];
    calls += 1;
    return Promise.resolve(answer ?? { status: 'failed' });
  });
  api.createCombo.mockImplementation(() => Promise.resolve({ status: 'ok', offerId: NEW_COMBO }));
  api.comboToppings.mockImplementation(toppingsOf);
  return api;
}

export async function combosRegion(name: string | RegExp): Promise<HTMLElement> {
  return screen.findByRole('region', { name });
}

export async function openNewCombo(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Kombi anlegen' }));
  const sheet = screen.getByRole('dialog', { name: 'Neue Kombi' });
  // Der erste Bestandteil ist offen; die Art wählt man, sobald die Karte da ist.
  await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
  return sheet;
}

export async function openComboEdit(name: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${name}` }));
  return screen.getByRole('dialog', { name });
}

// Kopf eines Bestandteils im Blatt (aufklappen und zuklappen).
export function partHead(sheet: HTMLElement, index: number): HTMLElement {
  return within(sheet).getByRole('button', { name: new RegExp(`^Bestandteil ${index}\\b`) });
}

export function heads(sheet: HTMLElement): string[] {
  return within(sheet)
    .getAllByRole('button', { name: /^Bestandteil \d/ })
    .map((head) => head.textContent ?? '');
}

// Name, Preis, Freitag; Bestandteil 1: zwei Pizzen 32 cm mit zwei Belägen; Bestandteil 2: Spaghetti Napoli.
export async function fillCombo(sheet: HTMLElement, name = 'Neue Familienkombi (erfunden)') {
  type(sheet, 'Name', name);
  type(sheet, 'Kombipreis in €', '25,90');
  press(sheet, 'Freitag');
  press(sheet, /^Ein Stück mehr/);
  pick(sheet, /Ganze Kategorie/);
  pick(sheet, 'Pizza');
  pick(sheet, '32 cm');
  press(sheet, /^Ein Belag mehr/);
  press(sheet, /^Ein Belag mehr/);
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Extra Käse' }));
  press(sheet, 'Champignons');
  press(sheet, 'Fertig: Bestandteil 1 zuklappen');
  press(sheet, 'Bestandteil hinzufügen');
  pick(sheet, /Einzelne Gerichte/);
  search(sheet, '125');
  press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
}

// Der Hinweis oben im Blatt (Ablehnung, Eingabe nach unklarem Anlegen); leer, wenn keiner dasteht.
export function topNote(sheet: HTMLElement): string {
  return sheet.querySelector('[data-focus-key="combo-top"]')?.textContent ?? '';
}
