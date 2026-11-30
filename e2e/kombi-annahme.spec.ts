import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import {
  amountPattern,
  CHEESE,
  CHEESE_32_CENTS,
  COLA,
  COLA_CENTS,
  createComboViaApi,
  enterCounter,
  enterOwner,
  escapeForRegExp,
  expectNoAxeViolations,
  MARGHERITA,
  MARGHERITA_32_CENTS,
  noHScroll,
  ONIONS,
  prepareComboMenu,
  SALAD,
  SALAD_CENTS,
  SALAD_NUMBER,
  SALAMI,
  SALAMI_32_CENTS,
  seedAndRead,
  setUpDevice,
  SIZE_32,
  toAreaChoice,
  type ComboMenu,
  type Seed,
} from './kombi-testaufbau.js';
import { expandExtras } from './extras-liste.js';

// Kombi in der Annahme im echten Browser gegen den echten Server (Prototyp annahme-bestellung, Zustände „Kombi ·
// Vorschlag“, „gewählt“, „4 Margherita“, „Ändern · Kombi übernommen“ und „aufgelöst“; ADR 0065 Nachtrag 2026-11-19,
// ADR 0040, ADR 0022). Die Kombi legt der Testaufbau über die Route des Inhabers an: 2 Pizzen 32 cm mit je bis zu
// 4 Belägen (Zwiebeln, Oliven, Paprika, Rucola), Salat, Cola für 27,90 €. Die Annahme nimmt zwei Pizzen, Salat und
// Cola auf, sieht den Vorschlag mit Ersparnis, wählt ihn und legt an; das Detail zeigt die Kombi. Eine Position mit
// 4 Margherita teilt „Wählen“ auf. Beim Ändern bleibt die Kombi übernommen, ein berührtes Teil löst sie auf, sie lässt
// sich neu wählen. Alle Beträge kommen vom Server. Dazu axe (hell und dunkel) bei Tablet-Breite und 390 px.
// Erfundene Testdaten, keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const COMBO_CENTS = 2790;
// Margherita mit Zwiebeln (inklusive) und extra Käse (obendrauf), Salami, Salat, Cola.
const ONIONS_32_CENTS = 80;
const LIST_CENTS =
  MARGHERITA_32_CENTS +
  ONIONS_32_CENTS +
  CHEESE_32_CENTS +
  SALAMI_32_CENTS +
  SALAD_CENTS +
  COLA_CENTS;
const WITH_COMBO_CENTS = COMBO_CENTS + CHEESE_32_CENTS;
const SAVING_CENTS = LIST_CENTS - WITH_COMBO_CENTS;
const TABLET = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };

function isPreview(request: Request): boolean {
  return new URL(request.url()).pathname === '/api/orders/preview' && request.method() === 'POST';
}

function hasCombos(request: Request): boolean {
  return isPreview(request) && (request.postData() ?? '').includes('"combos":[{');
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function suggestions(page: Page): Locator {
  return ticket(page).getByRole('group', { name: 'Kombi-Vorschläge' });
}

function comboBlock(page: Page, name: string): Locator {
  return ticket(page).getByRole('group', { name: `Kombi ${name}` });
}

function pickButton(page: Page, name: string): Locator {
  return ticket(page).getByRole('button', { name: `Wählen: Kombi ${name}` });
}

function card(page: Page): Locator {
  return page.getByRole('region', { name: 'Karte' });
}

async function startPickup(page: Page): Promise<void> {
  const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await newOrder.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

// Ein Tipp in der Karte nimmt ein Stück auf; wartet auf die Rechnung des Servers dazu.
async function takeFromCard(page: Page, entry: RegExp): Promise<void> {
  const answered = page.waitForResponse((res) => isPreview(res.request()));
  await card(page).getByRole('button', { name: entry }).click();
  expect((await answered).status()).toBe(200);
}

function pizza32(number: string, name: string): RegExp {
  // Kein `\b`: „ß“ und Ziffern am Ende sind in JavaScript keine sicheren Wortgrenzen.
  return new RegExp(`^${number} ${escapeForRegExp(name)}, ${SIZE_32} `);
}

async function takeBySearch(page: Page, query: string, entry: RegExp): Promise<void> {
  await page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ }).fill(query);
  await takeFromCard(page, entry);
}

const SALAD_ENTRY = new RegExp(`^${SALAD_NUMBER} ${escapeForRegExp(SALAD)}`);
const COLA_ENTRY = new RegExp(`^40 ${escapeForRegExp(COLA)}`);

// Extras im Positionsblatt der ersten Position mit diesem Namen, dann „Fertig“.
async function addExtras(page: Page, dish: string, extras: readonly string[]): Promise<void> {
  await ticket(page)
    .getByRole('button', { name: new RegExp(`${escapeForRegExp(dish)}.*: Extras und Notiz$`) })
    .first()
    .click();
  await expandExtras(page.getByRole('dialog'));
  const extrasGroup = page.getByRole('dialog').getByRole('group', { name: 'Extras' });
  await expect(extrasGroup).toBeVisible();
  for (const extra of extras) {
    const box = extrasGroup.getByRole('checkbox', {
      name: new RegExp(`^${escapeForRegExp(extra)}`),
    });
    const answered = page.waitForResponse((res) => isPreview(res.request()));
    await box.click();
    expect((await answered).status()).toBe(200);
    await expect(box).toHaveAttribute('aria-checked', 'true');
  }
  await page.getByRole('dialog').getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

// Zwei Pizzen (Margherita mit Zwiebeln und extra Käse, Salami), Salat und Cola.
async function familyOrder(page: Page): Promise<void> {
  await startPickup(page);
  await takeFromCard(page, pizza32('1', MARGHERITA));
  await addExtras(page, MARGHERITA, [ONIONS, CHEESE]);
  await takeFromCard(page, pizza32('2', SALAMI));
  await takeBySearch(page, 'Salat', SALAD_ENTRY);
  await takeBySearch(page, 'Cola', COLA_ENTRY);
}

async function choose(page: Page, name: string): Promise<void> {
  const answered = page.waitForResponse((res) => hasCombos(res.request()));
  await pickButton(page, name).click();
  expect((await answered).status()).toBe(200);
  await expect(comboBlock(page, name)).toBeVisible();
}

interface Created {
  readonly id: string;
  readonly orderNumber: string;
}

function stringAt(body: unknown, key: string): string {
  const value: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
  if (typeof value !== 'string') throw new Error(`Antwort ohne ${key}`);
  return value;
}

async function createPickup(page: Page, phone: string): Promise<Created> {
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);
  const next = page.getByRole('button', { name: /^Weiter: Kunde/ });
  if ((await next.count()) > 0) await next.click();
  await page.getByRole('textbox', { name: /^Name/ }).fill('Kombi-Abholung (erfunden)');
  const created = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Bestellung anlegen' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const body: unknown = await response.json();
  await expect(page.getByRole('region', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();
  return { id: stringAt(body, 'order_id'), orderNumber: stringAt(body, 'order_number') };
}

async function openDetail(page: Page, order: Created): Promise<Locator> {
  await page.goto(`/?order=${order.id}`);
  const dialog = page.getByRole('dialog', { name: `Bestellung ${order.orderNumber}` });
  await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
  return dialog;
}

async function openAmend(page: Page, order: Created): Promise<Locator> {
  const dialog = await openDetail(page, order);
  await dialog.getByRole('button', { name: 'Ändern', exact: true }).click();
  const view = page.getByRole('region', { name: `Bestellung ${order.orderNumber} ändern` });
  await expect(view.getByText('Neue Summe', { exact: true })).toBeVisible();
  return view;
}

// Die Bestellung mit Kombi direkt über die Route, in der Sitzung der Annahme (für die axe-Prüfung beim Ändern).
async function createComboOrderViaApi(page: Page, comboId: string): Promise<Created> {
  const response = await page.request.get('/api/menu');
  expect(response.status()).toBe(200);
  // Form siehe kombi-testaufbau.ts; die Antwort prüft der Server gegen sein Schema.
  const menu = (await response.json()) as {
    readonly categories: readonly {
      readonly items: readonly {
        readonly id: string;
        readonly name: string;
        readonly variants: readonly { readonly id: string; readonly name: string }[];
      }[];
    }[];
  };
  const line = (name: string, size: string | null) => {
    const item = menu.categories.flatMap((c) => c.items).find((i) => i.name === name);
    const variant = size === null ? item?.variants[0] : item?.variants.find((v) => v.name === size);
    if (item === undefined || variant === undefined) throw new Error(`${name} fehlt`);
    return { item_id: item.id, variant_id: variant.id, quantity: 1 };
  };
  const created = await page.request.post('/api/orders', {
    data: {
      order_type: 'pickup',
      idempotency_key: randomUUID(),
      contact_name: 'Kombi-Abholung (erfunden)',
      contact_phone: '+49 30 23125 793',
      items: [
        line(MARGHERITA, SIZE_32),
        line(SALAMI, SIZE_32),
        line(SALAD, null),
        line(COLA, null),
      ],
      combos: [{ offer_id: comboId, item_indexes: [0, 1, 2, 3] }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const body: unknown = await created.json();
  return { id: stringAt(body, 'order_id'), orderNumber: stringAt(body, 'order_number') };
}

async function prepare(page: Page, seed: Seed, name: string): Promise<string> {
  await setUpDevice(page, seed);
  await enterOwner(page, seed);
  const menu: ComboMenu = await prepareComboMenu(page);
  const comboId = await createComboViaApi(page, menu, { name, priceCents: COMBO_CENTS });
  await toAreaChoice(page);
  await enterCounter(page, seed);
  return comboId;
}

function comboName(): string {
  return `Familienabend ${randomUUID().slice(0, 6)} (erfunden)`;
}

// Liegt das fokussierte Element ganz im Bild (WCAG 2.4.11)? Im Fenster und, hat es einen Vorfahren, der in sich
// scrollt, auch in dessen sichtbarem Ausschnitt. Der Zettel rollt nach, solange er sich nach der Antwort des Servers
// noch setzt; darum wird darauf gewartet (`expect.poll`), nicht auf eine feste Zeit.
function focusFullyInView(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement) || element === document.body) return 'kein Fokus';
    const box = element.getBoundingClientRect();
    const where = `${Math.round(box.top)}–${Math.round(box.bottom)}`;
    if (box.top < 0 || box.bottom > window.innerHeight) {
      return `außerhalb des Fensters (${where}, Höhe ${window.innerHeight})`;
    }
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (
        (overflow === 'auto' || overflow === 'scroll') &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        const area = node.getBoundingClientRect();
        const top = area.top + node.clientTop;
        const bottom = top + node.clientHeight;
        if (box.top < top - 1 || box.bottom > bottom + 1) {
          return `angeschnitten (${where}, Bereich ${Math.round(top)}–${Math.round(bottom)})`;
        }
        break;
      }
    }
    return 'ganz im Bild';
  });
}

async function expectFocusFullyInView(page: Page, what: string): Promise<void> {
  await expect.poll(() => focusFullyInView(page), { message: what }).toBe('ganz im Bild');
}

// Im Querformat stehen Summe und Knöpfe des Zettels fest; „Änderung speichern“ muss ohne Scrollen ganz im Fenster
// liegen, auch wenn über der Liste der Hinweis „aufgelöst“ steht.
async function expectSaveFullyInWindow(page: Page, view: Locator): Promise<void> {
  const save = view.getByRole('button', { name: 'Änderung speichern' });
  await expect
    .poll(
      async () => {
        const box = await save.boundingBox();
        const height = page.viewportSize()?.height ?? 0;
        if (box === null) return 'nicht da';
        const where = `${Math.round(box.y)}–${Math.round(box.y + box.height)}, Fenster ${height}`;
        return box.y >= 0 && box.y + box.height <= height ? 'ganz im Fenster' : where;
      },
      { message: '„Änderung speichern“ nach dem Auflösen' },
    )
    .toBe('ganz im Fenster');
}

function salamiPart(view: Locator): Locator {
  return view.getByRole('button', {
    name: new RegExp(`${escapeForRegExp(SALAMI)}.*: Extras und Notiz$`),
  });
}

// Ein Teil der übernommenen Kombi berühren: Notiz an der Salami, „Fertig“, neue Rechnung abwarten. Das Blatt sagt, zu
// welcher Kombi das Teil gehört (`partOf`).
async function touchSalami(page: Page, view: Locator, partOf: string): Promise<void> {
  await salamiPart(view).click();
  const sheet = page.getByRole('dialog', { name: SALAMI });
  await expect(sheet).toContainText(partOf);
  await sheet.getByRole('textbox', { name: /^Notiz/ }).fill('gut durchgebacken');
  const recomputed = page.waitForResponse((res) => isPreview(res.request()));
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  expect((await recomputed).status()).toBe(200);
}

test.describe('Annahme: Kombi vorschlagen, wählen und ändern', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('Vorschlag mit Ersparnis, Wählen, Block mit Kombipreis, anlegen, Detail zeigt die Kombi; Ändern löst auf und wählt neu', async ({
    page,
  }) => {
    await page.setViewportSize(TABLET);
    const name = comboName();
    await prepare(page, seed, name);
    await familyOrder(page);

    // Vorschlag: ruhige Zeile über der Summe, Ersparnis vom Server.
    await expect(suggestions(page)).toContainText(`Kombi ${name} passt`);
    await expect(suggestions(page)).toContainText(amountPattern(SAVING_CENTS));
    await expect(ticket(page)).toContainText(amountPattern(LIST_CENTS));

    await choose(page, name);
    const block = comboBlock(page, name);
    await expect(block).toContainText(amountPattern(COMBO_CENTS));
    // Extra Käse zählt nicht als Belag der Kombi: sein Aufpreis steht rechts am Teil.
    await expect(block).toContainText(new RegExp(`[+]${amountPattern(CHEESE_32_CENTS).source}`));
    await expect(block).toContainText(`+ ${ONIONS} (inkl.)`);
    await expect(block).toContainText(`+ ${CHEESE}`);
    await expect(block.getByRole('list', { name: `Teile der Kombi ${name}` })).toBeVisible();
    await expect(
      block.getByRole('list', { name: `Teile der Kombi ${name}` }).getByRole('listitem'),
    ).toHaveCount(4);
    await expect(ticket(page)).toContainText(amountPattern(WITH_COMBO_CENTS));
    await expect(suggestions(page)).toHaveCount(0);
    await expect(ticket(page).getByRole('button', { name: `Kombi lösen: ${name}` })).toBeFocused();
    await expectFocusFullyInView(page, '„Kombi lösen“ nach „Wählen“');

    const order = await createPickup(page, '+49 30 23125 791');

    // Detail: die Kombi als Block mit Kombipreis und ihren Teilen.
    const detail = await openDetail(page, order);
    const parts = detail.getByRole('list', { name: `Teile der Kombi ${name}` });
    await expect(parts.getByRole('listitem')).toHaveCount(4);
    await expect(detail).toContainText(`Kombi ${name}`);
    await expect(detail).toContainText(amountPattern(COMBO_CENTS));
    await expect(detail).toContainText(amountPattern(WITH_COMBO_CENTS));

    // Ändern: Die Kombi bleibt als Ganzes übernommen.
    await detail.getByRole('button', { name: 'Ändern', exact: true }).click();
    const view = page.getByRole('region', { name: `Bestellung ${order.orderNumber} ändern` });
    await expect(view.getByText('Neue Summe', { exact: true })).toBeVisible();
    const carried = view.getByRole('group', { name: `Kombi ${name}` });
    await expect(carried).toContainText('Übernommen, Preise wie bestellt');
    await expect(carried).toContainText(amountPattern(COMBO_CENTS));
    await expect(view).toContainText(amountPattern(WITH_COMBO_CENTS));

    // Ein Teil berühren (Notiz an der Salami): Die Kombi löst sich auf, Preise nach Karte.
    await touchSalami(page, view, `Teil der Kombi ${name}`);
    await expect(view.getByRole('group', { name: `Kombi ${name}` })).toHaveCount(0);
    await expect(salamiPart(view)).toBeFocused();
    await expectFocusFullyInView(page, 'Salami nach dem Auflösen');
    await expect(view).toContainText(`Kombi ${name} aufgelöst, Preise nach Karte`);
    await expectSaveFullyInWindow(page, view);
    await expect(view).toContainText('Sie passt noch: über der Summe neu wählen.');
    await expect(view).toContainText(amountPattern(LIST_CENTS));

    // Erneut wählen: wieder Kombipreis, nicht mehr „übernommen“; speichern.
    const again = page.waitForResponse((res) => hasCombos(res.request()));
    await view.getByRole('button', { name: `Wählen: Kombi ${name}` }).click();
    expect((await again).status()).toBe(200);
    const chosen = view.getByRole('group', { name: `Kombi ${name}` });
    await expect(chosen).toContainText(amountPattern(COMBO_CENTS));
    await expect(chosen).not.toContainText('Übernommen');
    await expect(view).toContainText(amountPattern(WITH_COMBO_CENTS));
    await view.getByRole('button', { name: 'Änderung speichern' }).click();
    await expect(
      page.getByRole('heading', { name: `Bestellung ${order.orderNumber} geändert` }),
    ).toBeFocused();
    const read = await page.request.get(`/api/orders/${order.id}`);
    const after: unknown = await read.json();
    const groups: unknown =
      typeof after === 'object' && after !== null ? Reflect.get(after, 'combo_groups') : null;
    expect(Array.isArray(groups) ? groups.length : -1).toBe(1);
  });

  test('4 Margherita als eine Position: Wählen teilt auf', async ({ page }) => {
    await page.setViewportSize(TABLET);
    const name = comboName();
    await prepare(page, seed, name);
    await startPickup(page);
    for (let count = 0; count < 4; count += 1) {
      await takeFromCard(page, pizza32('1', MARGHERITA));
    }
    await takeBySearch(page, 'Salat', SALAD_ENTRY);
    await takeBySearch(page, 'Cola', COLA_ENTRY);

    await expect(suggestions(page)).toContainText(`Teilt auf: 2 von 4 ${MARGHERITA} in der Kombi`);
    const sent = page.waitForRequest(hasCombos);
    await choose(page, name);
    const body: unknown = (await sent).postDataJSON();
    const items: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'items') : null;
    const quantities = Array.isArray(items)
      ? items.map((item: unknown) =>
          typeof item === 'object' && item !== null ? Reflect.get(item, 'quantity') : null,
        )
      : [];
    // Zwei Margherita bleiben eine Position, je ein Stück geht in die Kombi.
    expect([...quantities].sort()).toEqual([1, 1, 1, 1, 2]);
    const parts = comboBlock(page, name).getByRole('list', { name: `Teile der Kombi ${name}` });
    await expect(parts.getByRole('listitem')).toHaveCount(4);
    await expect(parts.getByRole('listitem').filter({ hasText: MARGHERITA })).toHaveCount(2);
    await expect(comboBlock(page, name)).toContainText(amountPattern(COMBO_CENTS));
    await expect(ticket(page)).toContainText(amountPattern(COMBO_CENTS + 2 * MARGHERITA_32_CENTS));
  });

  // Querformat mit eigenem Scrollbereich der Positionen und festem Fuß des Zettels; hochkant scrollt die Seite als
  // Ganzes, dort steht „Änderung speichern“ nicht fest im Fenster.
  for (const { fixedFooter, ...size } of [
    { width: 1280, height: 800, fixedFooter: true },
    { width: 760, height: 1024, fixedFooter: false },
  ]) {
    test(`Fokus nach „Wählen“ und nach dem Auflösen ganz im Bild (${size.width} × ${size.height})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const name = comboName();
      const comboId = await prepare(page, seed, name);
      await familyOrder(page);
      await choose(page, name);
      await expect(
        ticket(page).getByRole('button', { name: `Kombi lösen: ${name}` }),
      ).toBeFocused();
      await expect(comboBlock(page, name)).toContainText(amountPattern(COMBO_CENTS));
      await expectFocusFullyInView(page, '„Kombi lösen“ nach „Wählen“');

      const order = await createComboOrderViaApi(page, comboId);
      const view = await openAmend(page, order);
      await touchSalami(page, view, `Teil der Kombi ${name}`);
      await expect(view).toContainText(`Kombi ${name} aufgelöst, Preise nach Karte`);
      await expect(salamiPart(view)).toBeFocused();
      await expectFocusFullyInView(page, 'Salami nach dem Auflösen');
      if (fixedFooter) await expectSaveFullyInWindow(page, view);
    });
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Vorschlag, gewählt und Ändern ohne axe-Befund bei Tablet-Breite und 390 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize(TABLET);
      const name = comboName();
      const comboId = await prepare(page, seed, name);
      await familyOrder(page);
      await expect(pickButton(page, name)).toBeVisible();
      await expectNoAxeViolations(page);
      await page.setViewportSize(PHONE);
      await expect(pickButton(page, name)).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Vorschlag 390 px' }).toBe(true);

      await page.setViewportSize(TABLET);
      await choose(page, name);
      await expectNoAxeViolations(page);
      await page.setViewportSize(PHONE);
      await expect(comboBlock(page, name)).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Gewählt 390 px' }).toBe(true);

      await page.setViewportSize(TABLET);
      const order = await createComboOrderViaApi(page, comboId);
      const view = await openAmend(page, order);
      await expect(view.getByRole('group', { name: `Kombi ${name}` })).toContainText(
        'Übernommen, Preise wie bestellt',
      );
      await expectNoAxeViolations(page);
      await page.setViewportSize(PHONE);
      await expect(view.getByRole('group', { name: `Kombi ${name}` })).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Ändern 390 px' }).toBe(true);
    });
  }
});
