import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  amountPattern,
  COLA,
  createComboViaApi,
  enterOwner,
  escapeForRegExp,
  expectNoAxeViolations,
  INCLUDED_TOPPINGS,
  noHScroll,
  openOffers,
  prepareComboMenu,
  SALAD,
  SALAD_NUMBER,
  seedAndRead,
  setUpDevice,
  SIZE_32,
  type Seed,
} from './kombi-testaufbau.js';

// Kombi auf der Seite „Angebote“ im echten Browser gegen den echten Server (Prototyp inhaber-angebote/kombi.js,
// ADR 0065 Nachtrag 2026-11-19): Der Inhaber legt „2 Pizzen 32 cm mit je bis zu 4 Belägen, Salat, Cola“ an, die
// Beläge wählt er als Chips aus den Extras der Pizzen. Die Liste zeigt die Kombi mit Preis, Tagen, Bestandteilen in
// Kurzform und dem Zustand als Wort; ändern, aus- und einschalten wirken sofort in der Liste. Dazu axe (hell und
// dunkel) für Liste und Blatt und kein waagerechter Überlauf bei 360 px. Die Karte ergänzt der Testaufbau über die
// Routen der Pflege. Erfundene Testdaten, keine festen Wartezeiten.

test.use({ serviceWorkers: 'block' });

const PRICE_CENTS = 2790;
const CHANGED_CENTS = 2690;

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

function combosRegion(page: Page): Locator {
  return page.getByRole('region', { name: /Kombis/ });
}

function comboCard(page: Page, name: string): Locator {
  return combosRegion(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) });
}

function cardButton(card: Locator, label: string, name: string): Locator {
  return card.getByRole('button', {
    name: new RegExp(`^${label}\\s*: ${escapeForRegExp(name)}$`),
  });
}

// Zustand als Wort an der Karte (an, aus, unvollständig …).
function stateWord(card: Locator, word: string): Locator {
  return card.getByText(word, { exact: true });
}

async function addItemsPart(page: Page, index: number, query: string, entry: RegExp) {
  await sheet(page).getByRole('button', { name: 'Bestandteil hinzufügen' }).click();
  await sheet(page)
    .getByRole('radio', { name: /^Einzelne Gerichte/ })
    .click();
  await sheet(page).getByRole('searchbox').fill(query);
  await sheet(page).getByRole('button', { name: entry }).click();
  await sheet(page)
    .getByRole('button', { name: new RegExp(`^Fertig\\s*: Bestandteil ${index} zuklappen$`) })
    .click();
}

test.describe('Inhaberbereich: Kombi anlegen und pflegen', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('Kombi mit zwei Pizzen, vier Belägen, Salat und Cola anlegen, ändern, aus- und einschalten', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const name = `Familienabend ${randomUUID().slice(0, 6)} (erfunden)`;
    await setUpDevice(page, seed);
    await enterOwner(page, seed);
    await prepareComboMenu(page);
    await openOffers(page);

    await expect(
      combosRegion(page).getByRole('heading', { name: 'Noch keine Kombis' }),
    ).toBeVisible();
    await combosRegion(page).getByRole('button', { name: 'Kombi anlegen' }).click();
    await expect(page.getByRole('dialog', { name: 'Neue Kombi' })).toBeVisible();
    await sheet(page).getByLabel('Name', { exact: true }).fill(name);
    await sheet(page).getByLabel('Kombipreis in €').fill('27,90');
    await sheet(page)
      .getByRole('button', { name: /^Jeden Tag/ })
      .click();

    // Bestandteil 1: zwei Pizzen 32 cm, je vier Beläge inklusive, als Chips aus den Extras.
    await sheet(page)
      .getByRole('button', { name: /^Ein Stück mehr/ })
      .click();
    await expect(sheet(page).getByRole('group', { name: 'Anzahl 2' })).toBeVisible();
    await sheet(page)
      .getByRole('radio', { name: /^Ganze Kategorie/ })
      .click();
    await sheet(page).getByRole('radio', { name: 'Pizza', exact: true }).click();
    await sheet(page).getByRole('radio', { name: SIZE_32, exact: true }).click();
    // Die Chips stehen da, sobald mindestens ein Belag inklusive ist.
    const chips = sheet(page).getByRole('group', { name: /^Welche Extras als Belag zählen/ });
    for (let count = 1; count <= 4; count += 1) {
      await sheet(page)
        .getByRole('button', { name: /^Ein Belag mehr/ })
        .click();
      await expect(
        sheet(page).getByRole('group', { name: `Beläge inklusive je Stück ${count}` }),
      ).toBeVisible();
    }
    // Die Chips kommen aus den Extras der Pizzen: auch extra Käse steht da, gewählt wird er nicht.
    await expect(chips.getByRole('button', { name: 'extra Käse', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    for (const topping of INCLUDED_TOPPINGS) {
      const chip = chips.getByRole('button', { name: topping, exact: true });
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(
      sheet(page).getByRole('group', { name: /^Welche Extras als Belag zählen · 4 gewählt/ }),
    ).toBeVisible();
    await sheet(page)
      .getByRole('button', { name: /^Fertig\s*: Bestandteil 1 zuklappen$/ })
      .click();

    // Bestandteile 2 und 3: Salat und Cola als einzelne Gerichte.
    await addItemsPart(
      page,
      2,
      'Salat',
      new RegExp(`^Hinzufügen\\s*: Nr\\. ${SALAD_NUMBER} · ${escapeForRegExp(SALAD)}`),
    );
    await addItemsPart(page, 3, 'Cola', new RegExp(`^Hinzufügen\\s*: Nr\\. 40 · Cola`));

    await sheet(page).getByRole('button', { name: 'Anlegen', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Die Liste: Name, Zustand als Wort, Preis, Tage, Bestellarten, Bestandteile in Kurzform.
    await expect(combosRegion(page).getByRole('heading', { name: 'Kombis · 1' })).toBeVisible();
    const card = comboCard(page, name);
    await expect(stateWord(card, 'an')).toBeVisible();
    await expect(card).toContainText(amountPattern(PRICE_CENTS));
    await expect(card).toContainText('für alles');
    await expect(card).toContainText('Jeden Tag');
    await expect(card).toContainText('Alle Bestellarten');
    await expect(card).toContainText('Bestandteile · 4 Stück');
    await expect(card).toContainText(`2× Pizza ${SIZE_32} (4 Beläge inkl.) · ${SALAD} · ${COLA}`);
    await expect(cardButton(card, 'Bearbeiten', name)).toBeFocused();

    // Ändern: neuer Preis, gespeichert, die Liste zeigt ihn.
    await cardButton(card, 'Bearbeiten', name).click();
    await expect(page.getByRole('dialog', { name })).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: /^Bestandteil 1\b/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await sheet(page).getByLabel('Kombipreis in €').fill('26,90');
    await sheet(page).getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card).toContainText(amountPattern(CHANGED_CENTS));
    await expect(card).not.toContainText(amountPattern(PRICE_CENTS));

    // Aus- und wieder einschalten an der Karte.
    await cardButton(card, 'Ausschalten', name).click();
    await expect(stateWord(card, 'aus')).toBeVisible();
    await expect(combosRegion(page)).toContainText('0 von 1 an.');
    await cardButton(card, 'Einschalten', name).click();
    await expect(stateWord(card, 'an')).toBeVisible();
    await expect(combosRegion(page)).toContainText('1 von 1 an.');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`Liste und Blatt ohne axe-Befund, kein Überlauf bei 360 px (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      const name = `Familienabend ${randomUUID().slice(0, 6)} (erfunden)`;
      await setUpDevice(page, seed);
      await enterOwner(page, seed);
      const menu = await prepareComboMenu(page);
      await createComboViaApi(page, menu, { name, priceCents: PRICE_CENTS });
      await openOffers(page);

      const card = comboCard(page, name);
      await expect(stateWord(card, 'an')).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Angebote 360 px' }).toBe(true);

      // Blatt „Bearbeiten“ mit aufgeklapptem Bestandteil: Anzahl, Auswahl und Belag-Chips.
      await cardButton(card, 'Bearbeiten', name).click();
      await expect(page.getByRole('dialog', { name })).toBeVisible();
      await sheet(page)
        .getByRole('button', { name: /^Bestandteil 1\b/ })
        .click();
      await expect(
        sheet(page)
          .getByRole('group', { name: /^Welche Extras als Belag zählen/ })
          .getByRole('button', { name: 'Oliven', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Blatt 360 px' }).toBe(true);
      await sheet(page).getByRole('button', { name: 'Zurück' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // Blatt „Neue Kombi“ mit offenem ersten Bestandteil.
      await combosRegion(page).getByRole('button', { name: 'Kombi anlegen' }).click();
      await expect(
        page.getByRole('dialog', { name: 'Neue Kombi' }).getByRole('radiogroup', {
          name: 'Was gehört dazu',
        }),
      ).toBeVisible();
      await expectNoAxeViolations(page);
      await expect.poll(() => noHScroll(page), { message: 'Neue Kombi 360 px' }).toBe(true);
    });
  }
});
