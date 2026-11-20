import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

// Gemeinsamer Testaufbau der Kombi-Spezifikationen (ADR 0065, Nachtrag 2026-11-19): Testdaten per `pnpm seed`, Gerät
// über den Einrichtungs-Link, Anmelden als Inhaber oder Annahme, dazu eine Karte, auf der „2 Pizzen 32 cm mit je bis
// zu 4 Belägen, Salat, Cola“ passt. Die Karte ergänzt der Inhaber über die Routen der Pflege, nicht über den Seed:
// Größe „groß“ heißt danach „32 cm“, es gibt einen Salat und an Margherita und Salami drei Beläge mehr. Alles
// erfunden; Rufnummern aus 030 23125 xxx.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';

export const MARGHERITA = 'Pizza Margherita (erfunden)';
export const SALAMI = 'Pizza Salami (erfunden)';
export const SALAD = 'Salat Bunt (erfunden)';
export const COLA = 'Cola 0,33 l (erfunden)';
export const SIZE_32 = '32 cm';
export const SALAD_NUMBER = '30';
export const SALAD_CENTS = 650;
// Aus `pnpm seed`: Margherita groß 10,95 €, Salami groß 11,95 €, Cola 2,50 €, extra Käse groß 1,50 €.
export const MARGHERITA_32_CENTS = 1095;
export const SALAMI_32_CENTS = 1195;
export const COLA_CENTS = 250;
export const CHEESE = 'extra Käse';
export const ONIONS = 'Zwiebeln';
export const CHEESE_32_CENTS = 150;
// Drei Beläge mehr an Margherita und Salami, Aufpreise je Größe (klein, 32 cm).
export const MORE_TOPPINGS = [
  ['Oliven', 90, 120],
  ['Paprika', 80, 120],
  ['Rucola', 100, 150],
] as const;
// Inklusive Beläge der Kombi: alles außer extra Käse.
export const INCLUDED_TOPPINGS = [ONIONS, ...MORE_TOPPINGS.map(([name]) => name)];

export interface Seed {
  readonly link: string;
  readonly counter: { readonly name: string; readonly pin: string };
  readonly owner: { readonly name: string };
}

export function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  const person = (role: 'owner' | 'annahme') => {
    for (const line of lines) {
      const match = new RegExp(`^(.*\\S)\\s{2,}${role}\\s+PIN\\s+(\\d{4,6})$`).exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        return { name: match[1], pin: match[2] };
      }
    }
    throw new Error(`keine Person mit Rolle ${role} in der Seed-Ausgabe`);
  };
  return { link, counter: person('annahme'), owner: person('owner') };
}

export function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
}

export async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

export function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

// Gerät über den Einrichtungs-Link: Der Inhaber wählt seine PIN, danach steht die Bereichswahl da.
export async function setUpDevice(page: Page, seed: Seed): Promise<void> {
  await page.goto(seed.link);
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function signInAs(page: Page, person: string, pin: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(person)) }).click();
  await tapDigits(page, pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Von der Bereichswahl in die Übersicht des Inhabers.
export async function enterOwner(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await expect(page.getByRole('heading', { name: 'Inhaber anmelden' })).toBeVisible();
  await signInAs(page, seed.owner.name, NEW_PIN);
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
}

export async function openOffers(page: Page): Promise<void> {
  await page
    .getByRole('region', { name: 'Einstellen' })
    .getByRole('link', { name: /^Angebote/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Angebote', level: 1 })).toBeVisible();
}

export async function toAreaChoice(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

// In die Annahme; ist noch niemand angemeldet, meldet sich die Annahme-Person an.
export async function enterCounter(page: Page, seed: Seed): Promise<void> {
  await page.getByRole('button', { name: /^Annahme/ }).click();
  const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  const person = page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.counter.name)) });
  await expect(newOrder.or(person)).toBeVisible();
  if (await person.isVisible()) await signInAs(page, seed.counter.name, seed.counter.pin);
  await expect(newOrder).toBeVisible();
}

// --- Karte über die Routen der Pflege (Sitzung des Inhabers) ------------------------------------------------------

// Nur die Felder, die der Aufbau liest; die Form prüft der Server gegen sein Schema.
interface Menu {
  readonly categories: readonly {
    readonly id: string;
    readonly name: string;
    readonly items: readonly {
      readonly id: string;
      readonly name: string;
      readonly variants: readonly { readonly id: string; readonly name: string }[];
    }[];
  }[];
}

interface Maintenance {
  readonly categories: readonly {
    readonly id: string;
    readonly name: string;
    readonly sizes?: readonly { readonly id: string; readonly name: string }[];
  }[];
}

async function getJson<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.status(), path).toBe(200);
  // Form siehe oben.
  return (await response.json()) as T;
}

async function postJson(page: Page, path: string, data: object, status = 201): Promise<unknown> {
  const response = await page.request.post(path, { data });
  expect(response.status(), `${path}: ${await response.text()}`).toBe(status);
  return response.json();
}

function stringAt(body: unknown, key: string): string {
  const value: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
  if (typeof value !== 'string') throw new Error(`Antwort ohne ${key}`);
  return value;
}

export interface ComboMenu {
  readonly pizzaCategoryId: string;
  readonly size32Id: string;
  readonly saladId: string;
  readonly colaId: string;
}

function itemOf(menu: Menu, name: string) {
  const item = menu.categories.flatMap((c) => c.items).find((candidate) => candidate.name === name);
  if (item === undefined) throw new Error(`${name} fehlt auf der Karte`);
  return item;
}

// Ergänzt die Karte für die Kombi; der Inhaber ist angemeldet.
export async function prepareComboMenu(page: Page): Promise<ComboMenu> {
  const maintenance = await getJson<Maintenance>(page, '/api/menu/maintenance');
  const pizza = maintenance.categories.find((category) => category.name === 'Pizza');
  const large = pizza?.sizes?.find((size) => size.name === 'groß');
  if (pizza === undefined || large === undefined) throw new Error('Pizza groß fehlt');
  await postJson(page, `/api/menu/sizes/${large.id}/name`, { name: SIZE_32 }, 200);

  const category = await postJson(page, '/api/menu/categories', {
    name: 'Salate',
    idempotency_key: randomUUID(),
  });
  const salad = await postJson(page, '/api/menu/items', {
    category_id: stringAt(category, 'categoryId'),
    name: SALAD,
    item_number: SALAD_NUMBER,
    tax_rate: 'reduced',
    default_price_cents: SALAD_CENTS,
    idempotency_key: randomUUID(),
  });

  const menu = await getJson<Menu>(page, '/api/menu');
  for (const name of [MARGHERITA, SALAMI]) {
    const item = itemOf(menu, name);
    const small = item.variants.find((variant) => variant.name === 'klein');
    const big = item.variants.find((variant) => variant.name === SIZE_32);
    if (small === undefined || big === undefined) throw new Error(`${name}: Größen fehlen`);
    for (const [topping, smallCents, bigCents] of MORE_TOPPINGS) {
      await postJson(page, `/api/menu/items/${item.id}/options`, {
        name: topping,
        surcharges: [
          { variant_id: small.id, surcharge_cents: smallCents },
          { variant_id: big.id, surcharge_cents: bigCents },
        ],
        idempotency_key: randomUUID(),
      });
    }
  }
  return {
    pizzaCategoryId: pizza.id,
    size32Id: large.id,
    saladId: stringAt(salad, 'itemId'),
    colaId: itemOf(menu, COLA).id,
  };
}

// Die Kombi über die Route des Inhabers: 2 Pizzen 32 cm mit je bis zu 4 Belägen, Salat, Cola, jeden Tag, alle
// Bestellarten. Gibt die ID zurück.
export async function createComboViaApi(
  page: Page,
  menu: ComboMenu,
  combo: { readonly name: string; readonly priceCents: number },
): Promise<string> {
  const created = await postJson(page, '/api/offers/combos', {
    name: combo.name,
    price_cents: combo.priceCents,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    order_types: ['delivery', 'pickup', 'takeaway'],
    active: true,
    components: [
      {
        quantity: 2,
        included_topping_count: 4,
        included_toppings: INCLUDED_TOPPINGS,
        selection: {
          mode: 'category',
          category_id: menu.pizzaCategoryId,
          size_id: menu.size32Id,
          excluded_item_ids: [],
        },
      },
      {
        quantity: 1,
        included_topping_count: 0,
        included_toppings: [],
        selection: { mode: 'items', items: [{ item_id: menu.saladId, size_id: null }] },
      },
      {
        quantity: 1,
        included_topping_count: 0,
        included_toppings: [],
        selection: { mode: 'items', items: [{ item_id: menu.colaId, size_id: null }] },
      },
    ],
    idempotency_key: randomUUID(),
  });
  return stringAt(created, 'offerId');
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

// Betrag wie auf dem Bildschirm, Leerzeichen vor „€“ beliebig (geschützt oder nicht).
export function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

export function amountText(cents: number): string {
  return EURO.format(cents / 100).replace(/\s/g, ' ');
}
