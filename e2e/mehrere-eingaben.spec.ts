import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Ende-zu-Ende: mehrere offene Eingaben auf „Neue Bestellung“ im echten Browser gegen den echten Server
// mit Seed-Daten (Prototyp annahme-bestellung, Kopf). Eine Abholung A anfangen, dazwischen über
// „Neue Bestellung“ eine zweite Eingabe B anlegen, zurück zu A: nichts verloren, nichts doppelt. Geht bei
// A die Antwort verloren, bleibt A gesperrt — B lässt sich trotzdem anlegen, und „Erneut versuchen“ an A
// ergibt genau eine Bestellung. Dazu axe hell und dunkel mit drei offenen Eingaben und die Kopfleiste
// bei 360 px. Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Erfundene
// Namen und Rufnummern, je Fall eindeutig.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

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
  if (codeLine === undefined) throw new Error('Geraete-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function signIn(page: Page, data: SeedData): Promise<void> {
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
  for (const digit of data.person.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

async function openPickup(page: Page): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function draftsGroup(page: Page): Locator {
  return page.getByRole('banner').getByRole('group', { name: 'Offene Eingaben' });
}

function draftButton(page: Page, label: RegExp): Locator {
  return draftsGroup(page).getByRole('button', { name: label });
}

function newDraftButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Neue Bestellung', exact: true });
}

function chooseType(page: Page, label: 'Abholung' | 'Mitnehmen'): Promise<void> {
  return page
    .getByRole('main')
    .getByRole('group', { name: 'Bestellart' })
    .getByRole('button', { name: label })
    .click();
}

// Funghi groß auf den Zettel; wartet, bis die Vorschau des Servers die Summe zeigt.
async function addFunghiAndWaitForSum(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }).click();
  await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
}

async function toCustomerStep(page: Page): Promise<void> {
  const next = page.getByRole('button', { name: /^Weiter: Kunde$/ });
  // Taste statt Tipp: „Bestellung anlegen“ folgt sofort (Tipp-Schutz).
  if ((await next.count()) > 0) await next.press('Enter');
  await expect(page.getByRole('heading', { name: 'Kunde' })).toBeVisible();
}

async function fillName(page: Page, name: string): Promise<void> {
  await toCustomerStep(page);
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
}

async function clickCreate(page: Page): Promise<void> {
  await toCustomerStep(page);
  await page.getByRole('button', { name: 'Bestellung anlegen' }).click();
}

function confirmationHeading(page: Page): Locator {
  return page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ });
}

async function orderNumberOnConfirmation(page: Page): Promise<string> {
  const heading = confirmationHeading(page);
  await expect(heading).toBeVisible();
  const match = /^Bestellung (.+) angelegt$/.exec(((await heading.textContent()) ?? '').trim());
  if (match?.[1] === undefined) throw new Error('Bestellnummer nicht lesbar');
  return match[1];
}

// Jeder Anlage-Body, der den Browser verlässt.
function recordCreateBodies(page: Page): string[] {
  const bodies: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders') {
      bodies.push(request.postData() ?? '');
    }
  });
  return bodies;
}

function keyOf(body: string): unknown {
  const parsed: unknown = JSON.parse(body);
  if (typeof parsed !== 'object' || parsed === null || !('idempotency_key' in parsed)) {
    throw new Error('Anlage ohne Idempotenz-Schlüssel');
  }
  return parsed.idempotency_key;
}

// Die nächste Anlage erreicht den Server, ihre Antwort geht verloren: die Eingabe ist danach gesperrt.
async function dropNextCreateResponse(page: Page): Promise<void> {
  let dropped = false;
  await page.route(
    (url) => url.pathname === '/api/orders',
    async (route) => {
      if (route.request().method() !== 'POST' || dropped) {
        await route.continue();
        return;
      }
      dropped = true;
      await route.fetch();
      await route.abort('failed');
    },
  );
}

async function toOverview(page: Page): Promise<void> {
  // Klingelt es, trägt auch der Hinweis der Hülle einen solchen Knopf.
  await page.getByRole('main').getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// --target-compact aus tokens.css: Knopf in einer Zeile.
const TARGET_COMPACT = 44;

async function expectTallEnough(locator: Locator, label: string): Promise<void> {
  const count = await locator.count();
  expect(count, `mindestens ein Tippziel „${label}“`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0, `Tippziel „${label}“ hoch`).toBeGreaterThanOrEqual(TARGET_COMPACT);
    expect(box?.width ?? 0, `Tippziel „${label}“ breit`).toBeGreaterThanOrEqual(TARGET_COMPACT);
  }
}

// Drei offene Eingaben mit Inhalt: A Abholung mit unklarem Ausgang (gesperrt), B Lieferung und C
// Mitnehmen mit je einem Artikel. Eine leere Eingabe würde „+ Neue Bestellung“ weiterverwenden.
async function threeDraftsOneLocked(page: Page, phone: string): Promise<void> {
  await openPickup(page);
  await addFunghiAndWaitForSum(page);
  await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phone);
  await fillName(page, 'Dreifach Probe (erfunden)');
  await dropNextCreateResponse(page);
  await clickCreate(page);
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
  // Der Abbruch löst eine Prüfung der Verbindung aus; weiter erst, wenn die App wieder online ist.
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );

  await newDraftButton(page).click();
  await page.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }).click();
  await newDraftButton(page).click();
  await chooseType(page, 'Mitnehmen');
  await page.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }).click();
  await expect(draftsGroup(page).getByRole('button')).toHaveCount(3);
  await expect(newDraftButton(page)).toHaveAttribute('aria-disabled', 'true');
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · mehrere offene Eingaben', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('A anfangen, B dazwischen anlegen, zurück zu A: nichts verloren, nichts doppelt', async ({
    page,
  }) => {
    const nameA = 'Mehrfach Eins (erfunden)';
    const nameB = 'Mehrfach Zwei (erfunden)';
    const phoneA = '+49 30 23125 711';
    const bodies = recordCreateBodies(page);

    await signIn(page, seed);
    await openPickup(page);
    await addFunghiAndWaitForSum(page);
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill(phoneA);
    await expect(draftButton(page, /^Abholung · 1 Artikel · …711$/)).toBeVisible();

    // Dazwischen: zweiter Gast am Tresen.
    await newDraftButton(page).click();
    await expect(draftButton(page, /^Lieferung · leer$/)).toHaveAttribute('aria-pressed', 'true');
    await chooseType(page, 'Mitnehmen');
    await addFunghiAndWaitForSum(page);
    await fillName(page, nameB);
    await clickCreate(page);
    const numberB = await orderNumberOnConfirmation(page);

    // Zurück zu A: Zettel und Rufnummer sind unverändert.
    await draftButton(page, /^Abholung/).click();
    await expect(draftButton(page, /^Abholung/)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('textbox', { name: /^Rufnummer/ })).toHaveValue(phoneA);
    await expect(
      ticket(page).getByRole('list', { name: 'Positionen' }).getByRole('listitem'),
    ).toHaveCount(1);
    await expect(ticket(page)).toContainText(/\d+,\d{2}\s*€/);
    await fillName(page, nameA);
    await clickCreate(page);
    const numberA = await orderNumberOnConfirmation(page);

    expect(numberA).not.toBe(numberB);
    expect(bodies).toHaveLength(2);
    expect(keyOf(bodies[0] ?? '{}')).not.toEqual(keyOf(bodies[1] ?? '{}'));
    expect(page.url()).not.toContain('23125');

    await toOverview(page);
    await expect(page.getByRole('button', { name: `Bestellung ${numberA} öffnen` })).toHaveCount(1);
    await expect(page.getByRole('button', { name: `Bestellung ${numberB} öffnen` })).toHaveCount(1);
  });

  test('Netzabbruch bei A: B wird trotzdem angelegt, „Erneut versuchen“ an A ergibt genau eine Bestellung', async ({
    page,
  }) => {
    const nameA = 'Abbruch Eins (erfunden)';
    const nameB = 'Abbruch Zwei (erfunden)';
    const bodies = recordCreateBodies(page);

    await signIn(page, seed);
    await openPickup(page);
    await addFunghiAndWaitForSum(page);
    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 712');
    await fillName(page, nameA);
    await dropNextCreateResponse(page);
    await clickCreate(page);
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
    await expect(draftButton(page, /^Abholung · ungeklärt · …712$/)).toBeVisible();
    // Der Abbruch löst eine Prüfung der Verbindung aus; weiter erst, wenn die App wieder online ist.
    await expect(page.getByRole('button', { name: 'Erneut versuchen' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );

    // A hängt fest; der nächste Gast wird trotzdem aufgenommen.
    await newDraftButton(page).click();
    await chooseType(page, 'Mitnehmen');
    await addFunghiAndWaitForSum(page);
    await fillName(page, nameB);
    await clickCreate(page);
    const numberB = await orderNumberOnConfirmation(page);
    await expect(draftButton(page, /^Abholung · ungeklärt · …712$/)).toBeVisible();

    await draftButton(page, /^Abholung · ungeklärt/).click();
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    const numberA = await orderNumberOnConfirmation(page);

    expect(numberA).not.toBe(numberB);
    expect(bodies).toHaveLength(3);
    // A zweimal mit genau demselben Body, B einmal mit eigenem Schlüssel.
    const [firstA, bodyB, againA] = bodies;
    expect(againA).toBe(firstA);
    expect(keyOf(bodyB ?? '{}')).not.toEqual(keyOf(firstA ?? '{}'));

    await toOverview(page);
    await expect(page.getByRole('button', { name: `Bestellung ${numberA} öffnen` })).toHaveCount(1);
    await expect(page.getByRole('button', { name: `Bestellung ${numberB} öffnen` })).toHaveCount(1);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse mit drei offenen Eingaben, eine gesperrt (${colorScheme})`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await page.emulateMedia({ colorScheme });
      await threeDraftsOneLocked(page, '+49 30 23125 713');
      await expectNoAxeViolations(page);

      await draftButton(page, /^Abholung · ungeklärt/).click();
      await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('360 px: Kopfleiste mit drei Eingaben ohne waagerechtes Scrollen, Tippziele groß genug', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await threeDraftsOneLocked(page, '+49 30 23125 714');

    expect(await noHScroll(page)).toBe(true);
    await expectTallEnough(draftsGroup(page).getByRole('button'), 'offene Eingabe');
    await expectTallEnough(newDraftButton(page), 'Neue Bestellung');
    await expectTallEnough(
      page.getByRole('banner').getByRole('button', { name: 'Übersicht', exact: true }),
      'Übersicht',
    );
    // Der Grund für die Sperre ist auch schmal zu sehen.
    await expect(page.getByText(/Höchstens 3 offene Eingaben/)).toBeVisible();
  });
});

// --- Fokus, schmale Breiten, Kontrastdesign -------------------------------------------------------------

// --target-min aus tokens.css: die Umschalter haben die Höhe der Bestellart.
const TARGET_MIN = 52;

function pressedDraft(page: Page): Locator {
  return draftsGroup(page).locator('[aria-pressed="true"]');
}

// Steht der gedrückte Umschalter im sichtbaren Teil der (schmal wischbaren) Gruppe? Ganz, oder — ist er
// breiter als dieser Teil — mit seinem Anfang am linken Rand.
async function pressedInsideScroller(page: Page): Promise<boolean> {
  const scroller = await draftsGroup(page).boundingBox();
  const pressed = await pressedDraft(page).boundingBox();
  if (scroller === null || pressed === null) return false;
  const startVisible = pressed.x >= scroller.x - 1;
  if (pressed.width > scroller.width) return startVisible && pressed.x <= scroller.x + 8;
  return startVisible && pressed.x + pressed.width <= scroller.x + scroller.width + 1;
}

test.describe('Annahme · mehrere offene Eingaben · Fokus und Darstellung', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('Fokus nach „+ Neue Bestellung“ im Suchfeld, nach dem Verwerfen auf dem gedrückten Umschalter', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openPickup(page);
    await page.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }).click();

    await newDraftButton(page).click();
    await expect(pressedDraft(page)).toHaveText(/Lieferung · leer/);
    await expect(
      page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ }),
    ).toBeFocused();

    await page.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }).click();
    await page.getByRole('button', { name: 'Eingabe verwerfen' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Verwerfen' }).click();
    await expect(pressedDraft(page)).toHaveText(/Abholung · 1 Artikel/);
    await expect(pressedDraft(page)).toBeFocused();
  });

  test('360 px: der gedrückte Umschalter wird sichtbar gemacht, „3/3“ zeigt weitere Eingaben', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);
    await threeDraftsOneLocked(page, '+49 30 23125 715');
    await expect(page.getByRole('banner').getByText('3/3')).toBeVisible();

    for (const label of [/^Abholung · ungeklärt/, /^Mitnehmen · 1 Artikel/]) {
      // Als Bedienhilfe: Zwei Tipps so kurz nacheinander gälten als Doppeltipp, sobald die Leiste nachscrollt.
      await draftButton(page, label).dispatchEvent('click');
      // Der Umschalter scrollt (je nach Einstellung weich) nach: warten, bis der gedrückte ganz drin ist.
      await expect.poll(() => pressedInsideScroller(page)).toBe(true);
    }
  });

  test('640 px (200 % Zoom): drei Eingaben ohne waagerechtes Scrollen, Umschalter in voller Höhe', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 640, height: 720 });
    await signIn(page, seed);
    await threeDraftsOneLocked(page, '+49 30 23125 716');

    expect(await noHScroll(page)).toBe(true);
    const buttons = draftsGroup(page).getByRole('button');
    for (let index = 0; index < (await buttons.count()); index += 1) {
      const box = await buttons.nth(index).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(TARGET_MIN);
    }
    await expectNoAxeViolations(page);
  });

  test('Kontrastdesign (forced-colors): gedrückte Eingabe erkennbar, axe ohne Verstöße', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await signIn(page, seed);
    await threeDraftsOneLocked(page, '+49 30 23125 717');
    await page.getByRole('heading', { level: 1, name: 'Neue Bestellung' }).focus();

    expect(await pressedDraft(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
      'solid',
    );
    await expectNoAxeViolations(page);
  });
});
