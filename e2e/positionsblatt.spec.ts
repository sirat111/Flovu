import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type Cookie,
  type Locator,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';

// Positionsblatt mit Größe und Preis im echten Browser gegen den echten Server: Eine andere Größe geht
// durch dieselbe Vorschau, Preis im Blatt und Summe im Zettel kommen neu aus deren Antwort, und bis dahin
// steht kein alter Betrag da. Das Blatt bleibt offen, der Fokus auf dem gewählten Knopf, der Verlauf
// unverändert. Offline steht im Blatt kein Betrag. Bei den Maßen des Tablets scrollt der Inhalt; die
// Preiszeile, „Fertig“ und „Position entfernen“ stehen fest darunter und sind ohne Scrollen zu sehen. Die Testdaten kennen kein Extra, das nur einer Größe
// gehört, und höchstens zwei Größen je Artikel: dafür wird die Antwort der Karte im Test abgeändert; die
// Vorschau rechnet weiter der Server. Der Service Worker ist gesperrt, damit er `page.route` nicht
// umgeht. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Rufnummern erfunden.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const PRICE_PENDING = 'Preis wird berechnet …';
const PRICE_OFFLINE = 'Preis ohne Verbindung nicht verfügbar. Keinen Betrag nennen.';
const EURO_SIGN = /€/;

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());

  let person: SeedPerson | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    const displayName = match?.[1];
    const pin = match?.[2];
    if (displayName === undefined || pin === undefined) continue;
    person = { displayName, pin };
    break;
  }
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Sitzung des ersten Anmeldens dieser Datei: jedes neue Anmelden liefe in die Anmelde-Drossel des Servers
// (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();

  await page
    .getByRole('button', {
      name: new RegExp(data.person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  await enterPin(page, data.person.pin);

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function arrayAt(value: unknown, key: string): readonly unknown[] {
  if (!isRecord(value)) throw new Error(`kein Objekt für ${key}`);
  const found = value[key];
  if (!Array.isArray(found)) throw new Error(`keine Liste unter ${key}`);
  const list: readonly unknown[] = found;
  return list;
}

function numberAt(value: unknown, path: readonly string[]): number {
  let at = value;
  for (const key of path) {
    if (!isRecord(at)) throw new Error(`kein Objekt für ${key}`);
    at = at[key];
  }
  if (typeof at !== 'number') throw new Error(`keine Zahl unter ${path.join('.')}`);
  return at;
}

function isPreview(request: Request): boolean {
  return new URL(request.url()).pathname === '/api/orders/preview' && request.method() === 'POST';
}

interface ServerAmounts {
  readonly line: number;
  readonly total: number;
}

// Beträge der ersten Position und der Summe, wie sie der Server genannt hat.
async function amountsOf(response: Response): Promise<ServerAmounts> {
  expect(response.status()).toBe(200);
  const answer: unknown = await response.json();
  if (!isRecord(answer) || !isRecord(answer.quote)) throw new Error('Vorschau-Antwort ohne quote');
  const [first] = arrayAt(answer.quote.goods, 'lines');
  return {
    line: numberAt(first, ['line_total_cents']),
    total: numberAt(answer, ['quote', 'charge', 'computed_total_cents']),
  };
}

const EURO = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function amountPattern(cents: number): RegExp {
  const text = EURO.format(cents / 100).replace(/\s/g, ' ');
  return new RegExp(text.replace(/[.]/g, '\\.').replace(' ', '\\s*'));
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

function priceLine(page: Page): Locator {
  return sheet(page).locator('.pos__price');
}

function sizeChip(page: Page, name: string): Locator {
  return sheet(page)
    .getByRole('group', { name: 'Größe' })
    .getByRole('button', { name: new RegExp(`^${name}\\s`) });
}

function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length);
}

// Abholung mit Artikel 23 groß, Rufnummer dazu, das Blatt offen; gibt die Beträge der ersten Antwort zurück.
async function openFunghiSheet(page: Page, phone: string): Promise<ServerAmounts> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  const answered = page.waitForResponse((res) => isPreview(res.request()));
  // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / })
    .click();
  const amounts = await amountsOf(await answered);
  await expect(ticket(page)).toContainText(amountPattern(amounts.total));
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);

  await ticket(page)
    .getByRole('button', { name: /: Extras und Notiz$/ })
    .click();
  await expect(sheet(page)).toBeVisible();
  await expect(priceLine(page)).toContainText(amountPattern(amounts.line));
  return amounts;
}

// Ändert in der Antwort der Karte den Artikel 23; die Vorschau rechnet weiter der Server.
async function withChangedFunghi(
  page: Page,
  change: (item: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>,
): Promise<void> {
  await page.route('**/api/menu', async (route) => {
    const response = await route.fetch();
    const menu: unknown = await response.json();
    if (!isRecord(menu)) throw new Error('Karte ohne Inhalt');
    const categories = arrayAt(menu, 'categories').map((category) => {
      if (!isRecord(category)) throw new Error('Kategorie ohne Inhalt');
      const items = arrayAt(category, 'items').map((item) =>
        isRecord(item) && item.item_number === '23' ? change(item) : item,
      );
      return { ...category, items };
    });
    await route.fulfill({ response, json: { ...menu, categories } });
  });
}

// „Zwiebeln“ hat für die erste Größe („klein“) keinen Aufpreis mehr.
async function onionOnlyLarge(page: Page): Promise<void> {
  await withChangedFunghi(page, (item) => ({
    ...item,
    options: arrayAt(item, 'options').map((option) => {
      if (!isRecord(option) || option.name !== 'Zwiebeln') return option;
      return { ...option, surcharges: arrayAt(option, 'surcharges').slice(1) };
    }),
  }));
}

const ONLY_LARGE_EXTRA = 'Belag nur groß (erfunden)';

// Ein drittes Extra nur für „groß“, das der Server nicht kennt: Solange es gewählt ist, lehnt die Vorschau
// ab; mit „klein“ fällt es weg, und die zwei echten Extras bleiben mit einem Betrag vom Server.
async function extraOnlyLarge(page: Page): Promise<void> {
  await withChangedFunghi(page, (item) => {
    const large = arrayAt(item, 'variants').find(
      (variant) => isRecord(variant) && variant.name === 'groß',
    );
    if (!isRecord(large)) throw new Error('keine Größe „groß“');
    return {
      ...item,
      options: [
        ...arrayAt(item, 'options'),
        {
          id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000099',
          name: ONLY_LARGE_EXTRA,
          surcharges: [{ variant_id: large.id, surcharge_cents: 300 }],
        },
      ],
    };
  });
}

// Blatt in „klein“ mit zwei verbliebenen Extras und dem Satz über das entfernte, ganz oben stehend.
async function twoExtrasAndSentence(page: Page, phone: string): Promise<void> {
  await extraOnlyLarge(page);
  await signIn(page, seed);
  const before = await openFunghiSheet(page, phone);
  await chooseExtra(page, 'extra Käse', amountPattern(before.total));
  await chooseExtra(page, 'Zwiebeln', amountPattern(before.total));
  await chooseExtra(page, ONLY_LARGE_EXTRA, amountPattern(before.total));
  await sizeChip(page, 'klein').click();
  await expect(sheet(page).getByText(`Größe klein. Entfernt: ${ONLY_LARGE_EXTRA}.`)).toBeVisible();
  await expect(priceLine(page).locator('b')).toBeVisible();
  await sheet(page).evaluate((el) => el.scrollTo({ top: 0 }));
}

// Die Preiszeile liegt ganz im Bild, unverdeckt und über den Knöpfen; was darin steht, ist treffbar.
async function expectPriceOverActions(page: Page, content: Locator): Promise<void> {
  await expectHittable(page, content, 'Inhalt der Preiszeile');
  await expectHittable(page, priceLine(page).getByText(/^\d+ Stück$/), 'Stückzahl');
  const price = await priceLine(page).boundingBox();
  const done = await sheet(page).getByRole('button', { name: 'Fertig' }).boundingBox();
  if (price === null || done === null) throw new Error('Preiszeile oder „Fertig“ nicht sichtbar');
  expect(price.y + price.height, 'Preiszeile über „Fertig“').toBeLessThanOrEqual(done.y);
  await expectHittable(page, sheet(page).getByRole('button', { name: 'Fertig' }), 'Fertig');
  await expectHittable(
    page,
    sheet(page).getByRole('button', { name: 'Position entfernen' }),
    'Position entfernen',
  );
}

// Ein Element samt Fokus-Umriss (3 px Linie, 3 px Abstand) liegt ganz über dem festen Bereich.
async function expectAboveFixedArea(page: Page, target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  const fixed = await sheet(page).locator('.sheet__actions').boundingBox();
  if (box === null || fixed === null) throw new Error(`${label}: nicht sichtbar`);
  expect(box.y, `${label}: oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height + 6, `${label}: über dem festen Bereich`).toBeLessThanOrEqual(fixed.y);
}

// Viele Größen, damit der Inhalt des Blatts auch im breiten Fenster länger ist als die Höhe.
async function manySizes(page: Page): Promise<void> {
  await withChangedFunghi(page, (item) => ({
    ...item,
    variants: [
      ...arrayAt(item, 'variants'),
      ...Array.from({ length: 30 }, (_, index) => ({
        id: `0a7a0a7a-0a7a-4a7a-8a7a-${String(index + 1).padStart(12, '0')}`,
        name: `Größe ${index + 1} (erfunden)`,
        price_cents: 1000 + index,
      })),
    ],
  }));
}

async function chooseExtra(page: Page, name: string, totalBefore: RegExp): Promise<void> {
  const select = sheet(page).getByRole('combobox', { name: 'Extras' });
  const value = await select
    .locator('option', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')} · `) })
    .getAttribute('value');
  if (value === null) throw new Error(`Extra „${name}“ nicht angeboten`);
  await select.selectOption(value);
  await expect(sheet(page).getByRole('list', { name: 'Gewählte Extras' })).toContainText(name);
  await expect(ticket(page)).not.toContainText(totalBefore);
}

// Der Punkt mitten im Element gehört zu ihm, liegt also im Bild und unter keiner festen Leiste.
async function expectHittable(page: Page, target: Locator, label: string): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) throw new Error(`${label}: nicht sichtbar`);
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('kein Fenster');
  expect(box.y, `${label}: oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${label}: unten im Bild`).toBeLessThanOrEqual(viewport.height);
  const hit = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return top !== null && (top === element || element.contains(top));
  });
  expect(hit, `${label}: nicht verdeckt`).toBe(true);
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test.describe('Annahme · Positionsblatt: Größe und Preis', () => {
  test('Größe per Tastatur wechseln: kein alter Betrag, dann Preis und Summe neu vom Server', async ({
    page,
  }) => {
    await signIn(page, seed);
    const before = await openFunghiSheet(page, '+49 30 23125 881');
    const entries = await historyLength(page);
    await expect(sizeChip(page, 'groß')).toHaveAttribute('aria-pressed', 'true');

    // Die Antwort zur neuen Größe wartet, bis der Stand dazwischen geprüft ist.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/orders/preview', async (route) => {
      await held;
      await route.continue();
    });
    const answered = page.waitForResponse((res) => isPreview(res.request()));

    // Vom Stück über „Noch ein Stück“ zur Größe.
    await page.keyboard.press('Tab');
    await expect(sheet(page).getByRole('button', { name: 'Noch ein Stück' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(sizeChip(page, 'klein')).toBeFocused();
    await page.keyboard.press('Enter');

    await expect(sizeChip(page, 'klein')).toHaveAttribute('aria-pressed', 'true');
    await expect(sizeChip(page, 'groß')).toHaveAttribute('aria-pressed', 'false');
    await expect(priceLine(page)).toHaveText(`1 Stück${PRICE_PENDING}`);
    await expect(ticket(page)).not.toContainText(amountPattern(before.total));
    await expect(ticket(page)).toContainText('Summe wird berechnet');

    release();
    const response = await answered;
    const after = await amountsOf(response);
    await page.unroute('**/api/orders/preview');

    expect(after.total).toBeLessThan(before.total);
    await expect(priceLine(page)).toContainText(amountPattern(after.line));
    await expect(ticket(page)).toContainText(amountPattern(after.total));
    await expect(ticket(page)).toContainText('23 Pizza Funghi (erfunden), klein');
    // Blatt offen, Fokus auf dem Knopf, kein Schritt im Verlauf.
    await expect(sheet(page)).toBeVisible();
    await expect(sizeChip(page, 'klein')).toBeFocused();
    expect(await historyLength(page)).toBe(entries);
    await expect(page.getByRole('status').filter({ hasText: 'Größe klein.' })).toHaveCount(1);
    // Ansagen nennen keinen Betrag.
    for (const region of await page.getByRole('status').all()) {
      await expect(region).not.toContainText(EURO_SIGN);
    }
  });

  test('ein Extra ohne Aufpreis in der neuen Größe fällt sichtbar und hörbar weg', async ({
    page,
  }) => {
    await onionOnlyLarge(page);
    await signIn(page, seed);
    const before = await openFunghiSheet(page, '+49 30 23125 882');
    await chooseExtra(page, 'extra Käse', amountPattern(before.total));
    await chooseExtra(page, 'Zwiebeln', amountPattern(before.total));

    const answered = page.waitForResponse((res) => {
      if (!isPreview(res.request())) return false;
      const [first] = arrayAt(res.request().postDataJSON(), 'items');
      return isRecord(first) && Array.isArray(first.option_ids) && first.option_ids.length === 1;
    });
    await sizeChip(page, 'klein').click();
    const after = await amountsOf(await answered);

    const sentence = 'Größe klein. Entfernt: Zwiebeln.';
    await expect(sheet(page).getByText(sentence)).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: sentence })).toHaveCount(1);
    const chosen = sheet(page).getByRole('list', { name: 'Gewählte Extras' });
    await expect(chosen).toContainText('extra Käse');
    await expect(chosen).not.toContainText('Zwiebeln');
    await expect(priceLine(page)).toContainText(amountPattern(after.line));
    await expect(sizeChip(page, 'klein')).toBeFocused();
  });

  test('offline steht im Blatt kein Betrag, auch nicht der zuletzt berechnete', async ({
    page,
    context,
  }) => {
    await signIn(page, seed);
    const before = await openFunghiSheet(page, '+49 30 23125 883');

    await context.setOffline(true);

    await expect(priceLine(page)).toHaveText(`1 Stück${PRICE_OFFLINE}`);
    await expect(priceLine(page)).not.toContainText(EURO_SIGN);
    await expect(ticket(page)).not.toContainText(amountPattern(before.total));
    // Der Kartenpreis der Größe bleibt: er ist keine Rechnung.
    await expect(sizeChip(page, 'groß')).toContainText(EURO_SIGN);

    await context.setOffline(false);
  });

  test.describe('mit Touch', () => {
    test.use({ hasTouch: true });

    test('ein Tipp wechselt die Größe, der Fokus steht auf dem Knopf, das Blatt bleibt', async ({
      page,
    }) => {
      await signIn(page, seed);
      await openFunghiSheet(page, '+49 30 23125 884');
      const entries = await historyLength(page);

      await sizeChip(page, 'klein').tap();

      await expect(sizeChip(page, 'klein')).toHaveAttribute('aria-pressed', 'true');
      await expect(sizeChip(page, 'klein')).toBeFocused();
      await expect(sheet(page)).toBeVisible();
      expect(await historyLength(page)).toBe(entries);
    });
  });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1280, height: 700 },
    { width: 800, height: 1280 },
    { width: 800, height: 600 },
  ]) {
    test.describe(`${viewport.width} × ${viewport.height}`, () => {
      test.use({ viewport });

      test('Tippziele der Größen, „Fertig“ und „Position entfernen“ erreichbar', async ({
        page,
      }) => {
        await signIn(page, seed);
        await openFunghiSheet(page, '+49 30 23125 885');

        await expectHittable(page, sheet(page).getByRole('button', { name: 'Fertig' }), 'Fertig');
        await expectHittable(
          page,
          sheet(page).getByRole('button', { name: 'Position entfernen' }),
          'Position entfernen',
        );
        const chip = await sizeChip(page, 'klein').boundingBox();
        expect(chip?.height ?? 0).toBeGreaterThanOrEqual(52);
      });

      test('langer Inhalt: nur das Blatt scrollt, die Aktionen bleiben, nichts liegt darunter', async ({
        page,
      }) => {
        await manySizes(page);
        await signIn(page, seed);
        await openFunghiSheet(page, '+49 30 23125 886');
        const done = sheet(page).getByRole('button', { name: 'Fertig' });
        const remove = sheet(page).getByRole('button', { name: 'Position entfernen' });

        const scrolls = await sheet(page).evaluate((el) => el.scrollHeight > el.clientHeight);
        expect(scrolls).toBe(true);
        await expectHittable(page, done, 'Fertig');
        await expectHittable(page, remove, 'Position entfernen');

        // Der letzte Knopf der Größen per Fokus: das Blatt rollt ihn über die festen Aktionen.
        const last = sheet(page).getByRole('button', { name: /^Größe 30 \(erfunden\)\s/ });
        await last.focus();
        await expectHittable(page, last, 'letzte Größe mit Fokus');

        await expectAboveFixedArea(page, last, 'letzte Größe mit Fokus');

        await sheet(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        await expectPriceOverActions(page, priceLine(page).locator('b'));
      });

      test('langer Inhalt: der Fokus auf dem letzten Feld liegt nicht unter dem festen Bereich', async ({
        page,
        context,
      }) => {
        await manySizes(page);
        await signIn(page, seed);
        await openFunghiSheet(page, '+49 30 23125 890');
        const note = sheet(page).getByRole('textbox', { name: /^Notiz/ });

        await note.focus();
        await expectAboveFixedArea(page, note, 'Notiz mit Fokus');

        // Offline ist der Stand der längste Inhalt der Preiszeile: Der feste Bereich wächst unter dem
        // stehenden Fokus, ohne dass der Browser nachrollt.
        await context.setOffline(true);
        await expect(priceLine(page)).toContainText(PRICE_OFFLINE);
        await expectAboveFixedArea(page, note, 'Notiz mit stehendem Fokus, offline');

        // Der Fokus kommt neu von oben: der Browser rollt die Notiz selbst in Sicht.
        await sizeChip(page, 'klein').focus();
        await expect(sizeChip(page, 'klein')).toBeInViewport();
        await note.focus();
        await expectAboveFixedArea(page, note, 'Notiz mit neuem Fokus, offline');
        await context.setOffline(false);
      });
    });
  }

  for (const viewport of [
    { width: 1280, height: 755 },
    { width: 1280, height: 700 },
    { width: 800, height: 600 },
  ]) {
    test.describe(`fest über den Knöpfen, ${viewport.width} × ${viewport.height}`, () => {
      test.use({ viewport });

      test('mit zwei Extras und dem Satz über das entfernte: der Betrag steht ohne Scrollen über den Knöpfen', async ({
        page,
      }) => {
        await twoExtrasAndSentence(page, '+49 30 23125 891');

        await expectPriceOverActions(page, priceLine(page).locator('b'));
      });

      test('offline: „Keinen Betrag nennen“ steht ohne Scrollen über den Knöpfen', async ({
        page,
        context,
      }) => {
        await twoExtrasAndSentence(page, '+49 30 23125 892');

        await context.setOffline(true);

        await expect(priceLine(page)).toContainText(PRICE_OFFLINE);
        await expectPriceOverActions(page, priceLine(page).getByText(PRICE_OFFLINE));
        await context.setOffline(false);
      });
    });
  }

  test.describe('Tastatur offen', () => {
    test.use({ viewport: { width: 1280, height: 755 } });

    test('Notiz und Knöpfe bleiben im Bild, die Preiszeile auch', async ({ page, context }) => {
      await twoExtrasAndSentence(page, '+49 30 23125 893');
      const note = sheet(page).getByRole('textbox', { name: /^Notiz/ });

      await note.focus();
      await expect(note).toBeFocused();
      await page.setViewportSize({ width: 1280, height: 400 });

      // Das stehende Feld rollt der Browser nach dem Schrumpfen selbst in Sicht, nicht im selben Schritt.
      const counter = sheet(page).getByText(/^\d+ von 140 Zeichen$/);
      await expect(async () => {
        await expectAboveFixedArea(page, note, 'Notiz mit Fokus');
        await expectAboveFixedArea(page, counter, 'Zähler der Notiz');
      }).toPass();
      await expectPriceOverActions(page, priceLine(page).locator('b'));

      // Offline wächst der feste Bereich unter dem stehenden Fokus.
      await context.setOffline(true);
      await expect(priceLine(page)).toContainText(PRICE_OFFLINE);
      await expectAboveFixedArea(page, note, 'Notiz mit Fokus, offline');
      await expectPriceOverActions(page, priceLine(page).getByText(PRICE_OFFLINE));
      // Der Zähler ist nicht fokussierbar: Der längere Stand darf ihn antasten, bis man ans Ende rollt.
      await sheet(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
      await expectAboveFixedArea(page, note, 'Notiz am Ende, offline');
      await expectAboveFixedArea(page, counter, 'Zähler der Notiz am Ende, offline');
      await context.setOffline(false);
    });
  });

  test.describe('schmal', () => {
    test.use({ viewport: { width: 360, height: 740 } });

    test('die Stückzahl bleibt auf einer Zeile, auch neben dem langen Stand ohne Verbindung', async ({
      page,
      context,
    }) => {
      await signIn(page, seed);
      await openFunghiSheet(page, '+49 30 23125 888');

      await context.setOffline(true);
      await expect(priceLine(page)).toContainText(PRICE_OFFLINE);

      const lines = await priceLine(page)
        .getByText('1 Stück')
        .evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
        });
      expect(lines).toBe(1);

      await context.setOffline(false);
    });
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstöße im Blatt mit Größe, Preis und entferntem Extra (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await onionOnlyLarge(page);
      await signIn(page, seed);
      const before = await openFunghiSheet(page, '+49 30 23125 887');
      const plain = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect.soft(plain.violations, 'Blatt mit Preis').toEqual([]);

      await chooseExtra(page, 'Zwiebeln', amountPattern(before.total));
      await sizeChip(page, 'klein').click();
      await expect(sheet(page).getByText('Größe klein. Entfernt: Zwiebeln.')).toBeVisible();
      await expect(priceLine(page).locator('b')).toBeVisible();
      const changed = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect.soft(changed.violations, 'Blatt mit entferntem Extra').toEqual([]);
    });
  }
});
