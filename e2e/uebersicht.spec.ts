import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { tapOnceSeen } from './live-aufbau.js';
import { isWebkitViewportNotice } from './webkit-konsole.js';

// Ende-zu-Ende der Bestelluebersicht nach Prototyp-HTML im echten Browser gegen den echten Server mit
// Seed-Daten (ADR 0035/0037). Geraete-Code und PIN werden PROGRAMMATISCH aus der Seed-Ausgabe gelesen,
// nie hart kodiert. Keine festen Wartezeiten — nur web-first-Assertions und expect-Polling.
// Mutationen (Beenden, Stornieren, Quittieren) veraendern den Seed; die betroffenen Faelle seeden vorher frisch.

// Sammelstelle fuer CSP-Verstoesse im Browser, gesetzt per addInitScript.
declare global {
  interface Window {
    __cspViolations: string[];
  }
}

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geraete-Code und eine Annahme-Person aus der Ausgabe.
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

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Richtet das Geraet ein, meldet die Annahme-Person an und wartet auf die geladene Uebersicht.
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
  await enterPin(page, data.person.pin);

  // Die geladene Uebersicht: die Spaltenueberschrift steht erst, wenn die offene Liste da ist.
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

// Die eine Zeile, die den gegebenen Text traegt (Rolle listitem + sichtbarer Text, keine CSS-Klasse).
function rowWith(page: Page, text: string): Locator {
  return page.getByRole('listitem').filter({ hasText: text });
}

// Eine Spalte der Uebersicht ueber ihre Ueberschrift (Region mit aria-labelledby).
function lane(page: Page, title: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${title}\\b`) });
}

// Oeffnet die Zeile ueber ihren Oeffnen-Knopf und gibt Nummer, Knopf und das Dialog-Blatt zurueck.
async function openRow(
  page: Page,
  text: string,
): Promise<{ orderNumber: string; openButton: Locator; dialog: Locator }> {
  const row = rowWith(page, text);
  const openButton = row.getByRole('button', { name: /öffnen$/ });
  const label = (await openButton.textContent()) ?? '';
  const match = /^Bestellung (.+) öffnen$/.exec(label.trim());
  if (match?.[1] === undefined) throw new Error(`Bestellnummer nicht aus "${label}" lesbar`);
  const orderNumber = match[1];
  await openButton.click();
  const dialog = page.getByRole('dialog', { name: `Bestellung ${orderNumber}` });
  await expect(dialog.getByRole('heading', { name: `Bestellung ${orderNumber}` })).toBeVisible();
  return { orderNumber, openButton, dialog };
}

// Liest die Zahl „Erledigt heute: N" aus dem Fuß.
async function readDoneCount(page: Page): Promise<number> {
  const foot = page.getByRole('link', { name: /Erledigt heute:/ });
  const text = (await foot.textContent()) ?? '';
  const match = /Erledigt heute:\s*(\d+)/.exec(text);
  if (match?.[1] === undefined) throw new Error(`„Erledigt heute" nicht aus "${text}" lesbar`);
  return Number(match[1]);
}

function noHScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

// Jedes Tippziel eines Locators ist mindestens `min` Pixel hoch.
async function expectTallEnough(locator: Locator, label: string, min = 44): Promise<void> {
  const count = await locator.count();
  expect(count, `mindestens ein Tippziel „${label}"`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await locator.nth(index).boundingBox();
    expect(box?.height ?? 0, `Tippziel „${label}" >= ${min} px`).toBeGreaterThanOrEqual(min);
  }
}

// Seed-Namen der offenen Bestellungen (alles erfunden).
const DELIVERY = 'Familie Muster (erfunden)'; // KI-Lieferung, unquittiert
const PICKUP = 'Abholung Beispiel (erfunden)';
const TAKEAWAY = 'Gast ohne Namen'; // Mitnehmen ohne Name

let seed: SeedData;

test.describe.configure({ mode: 'serial' });
// Hier wird keine Antwort vorgetäuscht; WebKit prüft die App deshalb samt Service Worker (playwright.config.ts).
test.use({ serviceWorkers: 'allow' });

test.describe('Annahme · Uebersicht', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  // (1) Kopf und Spalten nach dem Anmelden; die Neue-Bestellung-Knoepfe sind echte Knoepfe (die Seite
  // selbst prueft neue-bestellung.spec.ts).
  test('Kopf mit Neue-Bestellung-Gruppe und drei Spalten mit den Seed-Bestellungen', async ({
    page,
  }) => {
    await signIn(page, seed);

    // Kopf: Restaurant und die Gruppe „Neue Bestellung" mit drei Knoepfen ohne „Bald".
    const banner = page.getByRole('banner');
    await expect(banner).toContainText('Pizzeria Vorführung (erfunden)');
    const newGroup = banner.getByRole('group', { name: 'Neue Bestellung' });
    await expect(newGroup.getByRole('button')).toHaveCount(3);
    for (const name of [/Lieferung/, /Abholung/, /Mitnehmen/]) {
      await expect(newGroup.getByRole('button', { name }).first()).not.toContainText('Bald');
    }

    // Drei Spalten: zuerst „Quittieren", dann nach Bestellart.
    await expect(page.getByRole('heading', { name: 'Quittieren', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Abholung und Mitnehmen' })).toBeVisible();

    // Die unquittierte KI-Lieferung steht nur in „Quittieren", mit Nummer, Name, Summe und Adresszeile.
    const delivery = lane(page, 'Quittieren').getByRole('listitem').filter({ hasText: DELIVERY });
    await expect(delivery).toBeVisible();
    await expect(
      lane(page, 'Lieferungen').getByRole('listitem').filter({ hasText: DELIVERY }),
    ).toHaveCount(0);
    await expect(delivery).toContainText('Lindenweg (erfunden) 7');
    await expect(delivery).toContainText(/\d+,\d{2}\s*€/);
    const deliveryLabel =
      (await delivery.getByRole('button', { name: /öffnen$/ }).textContent()) ?? '';
    expect(deliveryLabel).toMatch(/^Bestellung \d+ öffnen$/);

    // Bestellungen von Hand legt der Eingang quittiert an: Abholung und Mitnehmen stehen in ihrer
    // Art-Spalte, nicht in „Quittieren".
    const counter = lane(page, 'Abholung und Mitnehmen');
    await expect(counter.getByRole('listitem').filter({ hasText: PICKUP })).toBeVisible();
    await expect(counter.getByRole('listitem').filter({ hasText: TAKEAWAY })).toBeVisible();
    const ackLane = lane(page, 'Quittieren');
    await expect(ackLane.getByRole('listitem').filter({ hasText: PICKUP })).toHaveCount(0);
    await expect(ackLane.getByRole('listitem').filter({ hasText: TAKEAWAY })).toHaveCount(0);
  });

  // (2) Jetzt-Leiste mit der unquittierten KI-Bestellung.
  test('Jetzt-Leiste zeigt die KI-Bestellung ohne Name; „Ansehen" oeffnet das Blatt', async ({
    page,
  }) => {
    await signIn(page, seed);

    const now = page.getByRole('region', { name: 'Jetzt' });
    await expect(now).toBeVisible();
    await expect(now).toContainText('Neue KI-Bestellung');
    // Eingangszeit gross und Nummer · Art · Adresszeile.
    await expect(now).toContainText(/\d{2}:\d{2}/);
    await expect(now).toContainText(/\d+ · Lieferung · Lindenweg \(erfunden\) 7/);
    // Kein Name und kein Preis in der Leiste.
    await expect(now).not.toContainText('Familie Muster (erfunden)');
    await expect(now).not.toContainText('€');

    // Die grosse Zeit heisst fuer Vorleser „Eingang …".
    await expect(now.locator('.now__time')).toContainText(/^\s*Eingang\s*\d{2}:\d{2}\s*$/);

    // „Quittieren" ist ein echter Knopf (kein „Bald"); hier nicht gedrueckt, das aendert den Seed.
    // „Ansehen" oeffnet das Blatt.
    const ack = now.getByRole('button', { name: /^Quittieren/ });
    await expect(ack).toBeVisible();
    await expect(ack).not.toContainText('Bald');
    await now.getByRole('button', { name: /Ansehen/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: /^Bestellung \d+$/ })).toBeVisible();
  });

  // (4) Blatt: Wellen-Status, Kasse-Hinweis, Stornieren ueber Grund-Chips.
  test('Blatt mit Wellen-Status und Kasse-Hinweis; Grund-Blatt sperrt ohne Grund', async ({
    page,
  }) => {
    await signIn(page, seed);

    // Abholung: Kasse-Hinweis und Wellen-Status mit drei Eintraegen.
    const { dialog } = await openRow(page, PICKUP);
    await expect(dialog.getByRole('list', { name: 'Stand der Bestellung' })).toBeVisible();
    await expect(
      dialog.getByRole('list', { name: 'Stand der Bestellung' }).getByRole('listitem'),
    ).toHaveCount(3);
    await expect(dialog).toContainText('an der Kasse des Restaurants');

    // Nebenaktion „Stornieren" oeffnet das Grund-Blatt.
    await dialog.getByRole('button', { name: 'Stornieren' }).click();
    const cancelSheet = page.getByRole('dialog', { name: /stornieren$/i });
    await expect(cancelSheet).toBeVisible();

    // Bestaetigen ohne Grund tut nichts (aria-disabled).
    const confirm = cancelSheet.getByRole('button', { name: 'Stornieren', exact: true });
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await expect(cancelSheet.getByText('Erst einen Grund wählen.')).toBeVisible();
    // Trotz Druck geschieht nichts (der Knopf ist aria-disabled, `force` umgeht nur die Aktionsprüfung).
    await confirm.click({ force: true });
    await expect(cancelSheet).toBeVisible();
    await expect(cancelSheet.getByText('Erst einen Grund wählen.')).toBeVisible();

    // Nach der Wahl eines Grundes ist nicht mehr gesperrt.
    await cancelSheet.getByRole('button', { name: 'Kunde hat abgesagt' }).click();
    await expect(confirm).not.toHaveAttribute('aria-disabled', 'true');
  });

  // (6) Grund „Sonstiges" zeigt das Textfeld mit Hinweis und Zaehler.
  test('Grund „Sonstiges" zeigt Freitext mit Hinweis „keine Namen" und Zeichenzaehler', async ({
    page,
  }) => {
    await signIn(page, seed);

    const { dialog } = await openRow(page, PICKUP);
    await dialog.getByRole('button', { name: 'Stornieren' }).click();
    const cancelSheet = page.getByRole('dialog', { name: /stornieren$/i });

    // Vor der Wahl kein Textfeld.
    await expect(cancelSheet.getByRole('textbox')).toHaveCount(0);

    await cancelSheet.getByRole('button', { name: 'Sonstiges' }).click();
    const note = cancelSheet.getByRole('textbox', { name: /Was ist passiert/ });
    await expect(note).toBeVisible();
    await expect(
      cancelSheet.getByText(/Bitte keine Namen, Telefonnummern oder Adressen\./),
    ).toBeVisible();
    await expect(cancelSheet.getByText(/^0 von \d+ Zeichen$/)).toBeVisible();

    // Der Zaehler steigt mit der Eingabe.
    await note.fill('Testeintrag');
    await expect(cancelSheet.getByText(/^11 von \d+ Zeichen$/)).toBeVisible();
  });

  // (7) Adresse traegt nur die UUID; Escape und Zurueck schliessen; Fokus zurueck; Blatt haelt den Fokus.
  test('Blatt: nur die UUID in der URL, Escape/Zurueck schliessen, Fokus bleibt im Blatt', async ({
    page,
  }) => {
    await signIn(page, seed);

    const { openButton, dialog } = await openRow(page, DELIVERY);

    // Positionen, Kunde, Adresse, Summe.
    await expect(dialog.getByRole('list', { name: 'Positionen' })).toBeVisible();
    await expect(dialog).toContainText('Pizza Margherita (erfunden)');
    await expect(dialog).toContainText('Familie Muster (erfunden)');
    await expect(dialog).toContainText('+49 30 23125 101');
    await expect(dialog).toContainText('Lindenweg (erfunden) 7');
    await expect(dialog).toContainText('Teststadt/Mitte (erfunden)');
    await expect(dialog).toContainText('Summe');

    // In der Adresse steht nur die Bestell-ID als UUID, keine Personendaten (Regel 8).
    await expect(page).toHaveURL(
      /\?order=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(page.url()).not.toMatch(/Muster|Lindenweg|23125/i);

    // Fokus-Einschluss: der Tab-Fokus erreicht weder die Person in der Leiste noch die „Bald"-Knoepfe
    // im Kopf — beide sind inert, waehrend das Blatt offen ist.
    for (let i = 0; i < 15; i += 1) {
      await page.keyboard.press('Tab');
      const reachedForbidden = await page.evaluate(() => {
        const active = document.activeElement;
        if (active === null) return false;
        const header = document.querySelector('header');
        const nav = document.querySelector('nav');
        return (header?.contains(active) ?? false) || (nav?.contains(active) ?? false);
      });
      expect(reachedForbidden, `Fokus erreicht Kopf/Leiste nicht (Tab ${i + 1})`).toBe(false);
    }

    // Escape schliesst und gibt den Fokus an die Zeile zurueck.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(openButton).toBeFocused();
    await expect(page).not.toHaveURL(/order=/);

    // Erneut oeffnen, dann schliesst die Zurueck-Taste das Blatt.
    await openRow(page, DELIVERY);
    await page.goBack();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page).not.toHaveURL(/order=/);
  });

  // (8) Unvollstaendige Bestellung: Hinweis ohne Nummer oder Daten, Inhaber verstaendigen; Fuss und Leiste;
  // Person meldet ab.
  test('unvollstaendige Bestellung, Fuss und Leiste; Personenwechsel und Abmelden', async ({
    page,
  }) => {
    await signIn(page, seed);

    // Hinweis auf die unvollstaendige Bestellung ohne Nummer, Name, Strasse oder Telefon.
    await expect(
      page.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeVisible();
    await expect(page.getByText(/Bitte ansehen|unvollständig gespeichert/)).toHaveCount(0);
    await expect(page.getByText('Lieferung Unvollständig (erfunden)')).toHaveCount(0);
    await expect(page.getByText('Musterweg (erfunden)')).toHaveCount(0);
    await expect(page.getByText('+49 30 23125 107')).toHaveCount(0);

    // Fuss „Erledigt heute: N · alle von heute ansehen" als Verweis auf „Heute".
    const foot = page.getByRole('link', {
      name: /Erledigt heute: \d+ · alle von heute ansehen/,
    });
    await expect(foot).not.toContainText('Bald');

    // Navigationsleiste: Bestellungen · Heute · Person.
    const nav = page.getByRole('navigation', { name: 'Ansichten' });
    await expect(nav.getByRole('link', { name: 'Bestellungen' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Heute' })).not.toContainText('Bald');

    // Der Person-Knopf führt zum Personenwechsel; „Bestellungen" führt ohne Abmelden zurück, dort
    // meldet „<Name> abmelden" ab (wie im Prototyp).
    await nav.getByRole('button', { name: /Person wechseln oder abmelden/ }).click();
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
    await nav.getByRole('link', { name: 'Bestellungen' }).click();
    await expect(page.getByRole('heading', { name: 'Offene Bestellungen' })).toBeAttached();
    await nav.getByRole('button', { name: /Person wechseln oder abmelden/ }).click();
    await page.getByRole('button', { name: `${seed.person.displayName} abmelden` }).click();
    await expect(page.getByRole('navigation', { name: 'Ansichten' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
  });

  // (9) axe hell und dunkel: Uebersicht, offenes Blatt, Rueckfrage, Grund-Blatt.
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe ohne Verstoesse auf Uebersicht, Blatt, Rueckfrage und Grund-Blatt (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page, seed);
      // Uebersicht mit drei Spalten und der Jetzt-Leiste mit „Quittieren".
      await expect(page.getByRole('heading', { name: 'Quittieren', exact: true })).toBeVisible();
      await expectNoAxeViolations(page); // Uebersicht

      // Blatt der unquittierten Bestellung: „Quittieren" ist die Haupt-Aktion.
      const unacked = await openRow(page, DELIVERY);
      await expect(unacked.dialog.getByRole('button', { name: /^Quittieren/ })).toBeVisible();
      await expectNoAxeViolations(page); // Blatt mit „Quittieren"
      await page.keyboard.press('Escape');
      await expect(unacked.dialog).toBeHidden();

      // Eine quittierte Bestellung hat das Beenden als Haupt-Aktion.
      const { dialog } = await openRow(page, PICKUP);
      await expectNoAxeViolations(page); // offenes Blatt

      // Rueckfrage ueber die Haupt-Aktion (ohne zu bestaetigen).
      await dialog.getByRole('button', { name: /^Abgeholt/ }).click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await expectNoAxeViolations(page); // Rueckfrage
      await confirm.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(confirm).toBeHidden();

      // Grund-Blatt ueber „Stornieren" (ohne zu bestaetigen).
      await dialog.getByRole('button', { name: 'Stornieren' }).click();
      await expect(page.getByRole('dialog', { name: /stornieren$/i })).toBeVisible();
      await expectNoAxeViolations(page); // Grund-Blatt
    });
  }

  // (10) Schmal (360 px): kein waagerechtes Scrollen; Tippziele >= 44 px, grosse Knoepfe >= 64 px.
  test('schmal (360 px): kein waagerechtes Scrollen, Tippziele >= 44 px, grosse Knoepfe >= 64 px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);

    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen auf der Uebersicht' })
      .toBe(true);

    // Bald-Knoepfe im Kopf und Zeilen-Statusknoepfe sind hohe Tippziele.
    const newGroup = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await expectTallEnough(newGroup.getByRole('button'), 'Bald-Knoepfe im Kopf');
    await expectTallEnough(
      page.getByRole('button', { name: /^(Geliefert|Abgeholt|Übergeben)\s*,\s*Bestellung \d+$/ }),
      'Zeilen-Statusknoepfe',
    );

    // Drei Spalten passen ohne seitliches Scrollen; „Quittieren" in Zeile und Jetzt-Leiste ist hoch genug.
    await expect(page.getByRole('heading', { name: 'Quittieren', exact: true })).toBeVisible();
    await expectTallEnough(
      lane(page, 'Quittieren').getByRole('button', { name: /^Quittieren/ }),
      'Quittieren in der Zeile',
    );
    // Grosse Knoepfe (btn--big) in der Jetzt-Leiste: 64 px wie im Design-System, nicht nur 44.
    await expectTallEnough(
      page.getByRole('region', { name: 'Jetzt' }).getByRole('button'),
      'grosse Knoepfe in der Jetzt-Leiste',
      64,
    );

    // Blatt der unquittierten Bestellung: kein waagerechtes Scrollen, „Quittieren" hoch genug.
    const unacked = await openRow(page, DELIVERY);
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen im Quittieren-Blatt' })
      .toBe(true);
    // Das Blatt laedt das Detail nach dem Oeffnen; erst wenn der Knopf sichtbar ist, lohnt das Messen.
    await expect(unacked.dialog.getByRole('button', { name: /^Quittieren/ })).toBeVisible();
    await expectTallEnough(
      unacked.dialog.getByRole('button', { name: /^Quittieren/ }),
      'Quittieren im Blatt',
      64,
    );
    await page.keyboard.press('Escape');
    await expect(unacked.dialog).toBeHidden();

    // Blatt: kein waagerechtes Scrollen.
    const { dialog } = await openRow(page, PICKUP);
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen mit geoeffnetem Blatt' })
      .toBe(true);

    // Rueckfrage: kein waagerechtes Scrollen.
    await dialog.getByRole('button', { name: /^Abgeholt/ }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen bei der Rueckfrage' })
      .toBe(true);
    await confirm.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(confirm).toBeHidden();

    // Grund-Blatt: kein waagerechtes Scrollen, Chips >= 44 px.
    await dialog.getByRole('button', { name: 'Stornieren' }).click();
    const cancelSheet = page.getByRole('dialog', { name: /stornieren$/i });
    await expect(cancelSheet).toBeVisible();
    await expect
      .poll(() => noHScroll(page), { message: 'kein waagerechtes Scrollen beim Grund-Blatt' })
      .toBe(true);
    await expectTallEnough(
      cancelSheet.getByRole('group', { name: 'Grund' }).getByRole('button'),
      'Grund-Chips',
    );
  });

  // Die Jetzt-Leiste klebt oben. Wer rueckwaerts tabbt, landet nie auf einem Knopf, den die Leiste
  // verdeckt (WCAG 2.4.11 Fokus nicht verdeckt).
  test('schmal (360 px): Shift+Tab auf einen Zeilenknopf unter der klebenden Leiste zeigt ihn frei', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await signIn(page, seed);

    const now = page.getByRole('region', { name: 'Jetzt' });
    await expect(now).toBeVisible();
    const target = lane(page, 'Quittieren')
      .getByRole('button', { name: /^Quittieren/ })
      .first();
    await expect(target).toBeVisible();

    // Die Seite so rollen, dass der Knopf genau unter der klebenden Leiste liegt.
    await target.evaluate((el) => {
      const bar = document.querySelector('section[aria-label="Jetzt"]');
      if (bar === null) throw new Error('Jetzt-Leiste fehlt');
      const barHeight = bar.getBoundingClientRect().height;
      const box = el.getBoundingClientRect();
      const wanted = Math.max(0, (barHeight - box.height) / 2);
      window.scrollBy({ top: box.top - wanted, behavior: 'instant' });
    });
    const covered = async (): Promise<boolean> => {
      const bar = await now.boundingBox();
      const box = await target.boundingBox();
      if (bar === null || box === null) return false;
      return box.y < bar.y + bar.height && box.y + box.height > bar.y;
    };
    expect(await covered(), 'Vorbedingung: der Knopf liegt unter der Leiste').toBe(true);

    // Fokus auf das naechste Tippziel nach dem Knopf, ohne zu rollen; dann Shift+Tab.
    await target.evaluate((el) => {
      const all = [
        ...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'),
      ].filter((node) => node.closest('[inert]') === null && node.getClientRects().length > 0);
      const next = all[all.indexOf(el as HTMLElement) + 1];
      if (next === undefined) throw new Error('kein Tippziel nach dem Knopf');
      next.focus({ preventScroll: true });
    });
    await page.keyboard.press('Shift+Tab');

    await expect(target).toBeFocused();
    await expect
      .poll(covered, { message: 'der fokussierte Knopf ist nicht von der Leiste verdeckt' })
      .toBe(false);
  });

  // (11) Keine unerwarteten Konsolen-/CSP-Fehler ueber den ganzen Ablauf.
  test('keine unerwarteten Konsolen-/CSP-Fehler ueber den ganzen Ablauf', async ({
    page,
    browserName,
  }) => {
    const consoleErrors = collectConsoleErrors(page, browserName);
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
      });
    });

    await signIn(page, seed);
    const { dialog } = await openRow(page, PICKUP);
    await dialog.getByRole('button', { name: 'Stornieren' }).click();
    await expect(page.getByRole('dialog', { name: /stornieren$/i })).toBeVisible();
    await page.keyboard.press('Escape'); // Grund-Blatt schliessen
    await page.keyboard.press('Escape'); // Detail-Blatt schliessen
    await expect(page.getByRole('dialog')).toBeHidden();

    const cspViolations = await page.evaluate(() => window.__cspViolations);
    expect(cspViolations, 'CSP-Verstoesse im Browser').toEqual([]);
    expect(consoleErrors, 'Konsolenfehler im Browser').toEqual([]);
  });

  // Mutationen aendern den Seed: vor jedem dieser Faelle frisch seeden (neuer Geraete-Code, Gerät neu).
  test.describe('Mutationen', () => {
    test.beforeEach(() => {
      seed = seedAndRead();
    });

    // (3) Zeilen-Statusknopf → Rueckfrage → Abbrechen/Bestaetigen → Toast → Bestellung weg → Fuss +1.
    test('Zeilen-Statusknopf beendet eine Abholung ueber die Rueckfrage', async ({ page }) => {
      await signIn(page, seed);

      const before = await readDoneCount(page);
      const pickup = rowWith(page, PICKUP);
      const statusButton = pickup.getByRole('button', { name: /^Abgeholt\s*,/ });

      // Rueckfrage: Abbrechen laesst alles stehen.
      await statusButton.click();
      let confirm = page.getByRole('alertdialog');
      const heading = (await confirm.getByRole('heading').textContent()) ?? '';
      const match = /Bestellung (\S+) als abgeholt beenden\?/.exec(heading);
      if (match?.[1] === undefined) throw new Error(`Bestellnummer nicht aus "${heading}" lesbar`);
      const orderNumber = match[1];
      await confirm.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(confirm).toBeHidden();
      await expect(pickup).toBeVisible();

      // „Ja, abgeholt" beendet: Toast ohne „Rueckgaengig", Bestellung weg, Fuss-Zahl +1.
      await statusButton.click();
      confirm = page.getByRole('alertdialog');
      await confirm.getByRole('button', { name: 'Ja, abgeholt' }).click();

      await expect(page.getByText(`Bestellung ${orderNumber} als abgeholt beendet.`)).toBeVisible();
      await expect(page.getByText(/Rückgängig/i)).toHaveCount(0);
      await expect(rowWith(page, PICKUP)).toHaveCount(0);
      await expect
        .poll(() => readDoneCount(page), { message: 'Fuss-Zahl steigt um 1' })
        .toBe(before + 1);
    });

    // (4) Blatt → Stornieren → Chip → Toast → Bestellung weg.
    test('Stornieren ueber das Grund-Blatt beendet die Bestellung', async ({ page }) => {
      await signIn(page, seed);

      const { orderNumber, dialog } = await openRow(page, PICKUP);
      await dialog.getByRole('button', { name: 'Stornieren' }).click();
      const cancelSheet = page.getByRole('dialog', {
        name: `Bestellung ${orderNumber} stornieren`,
      });
      await cancelSheet.getByRole('button', { name: 'Kunde hat abgesagt' }).click();
      await cancelSheet.getByRole('button', { name: 'Stornieren', exact: true }).click();

      await expect(
        page.getByText(`Bestellung ${orderNumber} storniert. Der Küche Bescheid sagen.`),
      ).toBeVisible();
      await expect(rowWith(page, PICKUP)).toHaveCount(0);
    });

    // (5) Lieferung → Nicht zugestellt → Chip → Toast → Bestellung weg.
    test('„Nicht zugestellt" beendet eine Lieferung ueber das Grund-Blatt', async ({ page }) => {
      await signIn(page, seed);

      const { orderNumber, dialog } = await openRow(page, DELIVERY);
      await dialog.getByRole('button', { name: 'Nicht zugestellt' }).click();
      const endSheet = page.getByRole('dialog', {
        name: `Bestellung ${orderNumber} nicht zugestellt`,
      });
      await endSheet.getByRole('button', { name: 'Nicht zustellbar' }).click();
      await endSheet.getByRole('button', { name: 'Als nicht zugestellt beenden' }).click();

      await expect(
        page.getByText(`Bestellung ${orderNumber} beendet: Nicht zustellbar.`),
      ).toBeVisible();
      await expect(rowWith(page, DELIVERY)).toHaveCount(0);
    });

    // (12) Jetzt-Leiste → Quittieren → Toast → Art-Spalte → „Alles im Fluss" → bleibt nach Neuladen.
    test('Quittieren in der Jetzt-Leiste: ein Tipp, Bestellung wandert in ihre Art-Spalte', async ({
      page,
      browserName,
    }) => {
      const consoleErrors = collectConsoleErrors(page, browserName);
      await watchCsp(page);
      await signIn(page, seed);

      const now = page.getByRole('region', { name: 'Jetzt' });
      const ackLane = lane(page, 'Quittieren');
      await expect(now).toContainText('Neue KI-Bestellung');
      await expect(ackLane.getByRole('listitem').filter({ hasText: DELIVERY })).toBeVisible();
      const orderNumber = await nowBarOrderNumber(page);

      // Ein Tipp, keine Rueckfrage.
      await tapOnceSeen(now.getByRole('button', { name: /^Quittieren/ }));
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(page.getByText(`Bestellung ${orderNumber} quittiert.`)).toBeVisible();
      await expect(page.getByText(/Rückgängig/i)).toHaveCount(0);

      // Die Bestellung steht in ihrer Art-Spalte, nicht mehr in „Quittieren".
      await expect(ackLane.getByRole('listitem').filter({ hasText: DELIVERY })).toHaveCount(0);
      await expect(
        lane(page, 'Lieferungen').getByRole('listitem').filter({ hasText: DELIVERY }),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Neu laden' })).toBeFocused();

      // Weitere wartende Bestellungen aus den Testdaten ebenso quittieren, bis nichts mehr wartet.
      for (let i = 0; i < 5; i += 1) {
        const more = now.getByRole('button', { name: /^Quittieren/ });
        if ((await more.count()) === 0) break;
        const next = await nowBarOrderNumber(page);
        await tapOnceSeen(more);
        await expect(page.getByText(`Bestellung ${next} quittiert.`)).toBeVisible();
        // Erst weiter, wenn die neu geladene Liste die quittierte Bestellung nicht mehr anbietet.
        await expect(now).not.toContainText(`${next} · `);
      }
      await expect(now).toContainText('Alles im Fluss.');
      await expect(ackLane.getByRole('listitem')).toHaveCount(0);

      // Nach dem Neuladen bleibt es quittiert (der Server hat es gespeichert).
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Jetzt' })).toContainText('Alles im Fluss.');
      await expect(
        lane(page, 'Lieferungen').getByRole('listitem').filter({ hasText: DELIVERY }),
      ).toBeVisible();
      await expect(lane(page, 'Quittieren').getByRole('listitem')).toHaveCount(0);

      // Die Bestellung zeigt im Blatt den Stand „Quittiert", ohne einen Druck zu behaupten.
      const { dialog } = await openRow(page, DELIVERY);
      const stages = dialog
        .getByRole('list', { name: 'Stand der Bestellung' })
        .getByRole('listitem');
      await expect(stages.nth(1)).toContainText('Quittiert');
      await expect(stages.nth(1)).not.toContainText('Bon gedruckt');
      await expect(dialog.getByRole('button', { name: /^Geliefert/ })).toBeVisible();

      await expectNoCspViolations(page);
      expect(consoleErrors, 'Konsolenfehler im Browser').toEqual([]);
    });

    // (13) Zeilenknopf „Quittieren" in der Spalte „Quittieren".
    test('Quittieren aus der Spalte „Quittieren" mit dem Zeilenknopf', async ({ page }) => {
      await signIn(page, seed);

      const row = lane(page, 'Quittieren').getByRole('listitem').filter({ hasText: DELIVERY });
      const button = row.getByRole('button', { name: /^Quittieren/ });
      await expect(row).toBeVisible();
      const label = (await row.getByRole('button', { name: /öffnen$/ }).textContent()) ?? '';
      const match = /^Bestellung (.+) öffnen$/.exec(label.trim());
      if (match?.[1] === undefined) throw new Error(`Bestellnummer nicht aus "${label}" lesbar`);
      const orderNumber = match[1];

      await tapOnceSeen(button);

      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(page.getByText(`Bestellung ${orderNumber} quittiert.`)).toBeVisible();
      await expect(
        lane(page, 'Lieferungen').getByRole('listitem').filter({ hasText: DELIVERY }),
      ).toBeVisible();
    });

    // (14) Quittieren aus dem Blatt; Stornieren bleibt dort erreichbar.
    test('Quittieren aus dem Blatt als Haupt-Aktion; Stornieren bleibt erreichbar', async ({
      page,
    }) => {
      await signIn(page, seed);

      const { orderNumber, dialog } = await openRow(page, DELIVERY);
      const stages = dialog
        .getByRole('list', { name: 'Stand der Bestellung' })
        .getByRole('listitem');
      await expect(stages.nth(1)).toContainText('Quittieren');
      await expect(dialog.getByRole('button', { name: 'Stornieren' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /^Geliefert/ })).toHaveCount(0);

      await dialog.getByRole('button', { name: /^Quittieren/ }).click();

      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(dialog).toBeHidden();
      await expect(page.getByText(`Bestellung ${orderNumber} quittiert.`)).toBeVisible();
      await expect(page).not.toHaveURL(/order=/);
      await expect(
        lane(page, 'Lieferungen').getByRole('listitem').filter({ hasText: DELIVERY }),
      ).toBeVisible();
    });

    // (15) axe hell und dunkel nach dem Quittieren (Toast sichtbar, drei Spalten).
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`axe ohne Verstoesse nach dem Quittieren (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await signIn(page, seed);

        const orderNumber = await nowBarOrderNumber(page);
        await tapOnceSeen(
          page.getByRole('region', { name: 'Jetzt' }).getByRole('button', { name: /^Quittieren/ }),
        );
        await expect(page.getByText(`Bestellung ${orderNumber} quittiert.`)).toBeVisible();
        await expectNoAxeViolations(page);
      });
    }
  });
});

// Liest die Bestellnummer der Bestellung in der Jetzt-Leiste („<Nr> · <Art> …").
async function nowBarOrderNumber(page: Page): Promise<string> {
  const text = (await page.getByRole('region', { name: 'Jetzt' }).textContent()) ?? '';
  const match = /(\d+) · (?:Lieferung|Abholung|Mitnehmen)/.exec(text);
  if (match?.[1] === undefined) throw new Error('Bestellnummer nicht aus der Jetzt-Leiste lesbar');
  return match[1];
}

// Sammelt Konsolenfehler; der 401 von GET /api/session beim Laden ohne Sitzung gehoert zum Anmeldeweg.
function collectConsoleErrors(page: Page, browserName: string): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const fromSession = msg.location().url.includes('/api/session');
    if (fromSession && /401 \(Unauthorized\)/.test(msg.text())) return;
    if (isWebkitViewportNotice(browserName, msg)) return;
    errors.push(msg.text());
  });
  return errors;
}

async function watchCsp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
    });
  });
}

async function expectNoCspViolations(page: Page): Promise<void> {
  const cspViolations = await page.evaluate(() => window.__cspViolations);
  expect(cspViolations, 'CSP-Verstoesse im Browser').toEqual([]);
}
