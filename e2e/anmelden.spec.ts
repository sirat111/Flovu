import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// ADR 0037: Ende-zu-Ende der Anmelde-Oberfläche im echten Browser gegen den echten Server
// mit Seed-Daten. Der Geräte-Code wird PROGRAMMATISCH aus der Seed-Ausgabe gelesen (nie hart kodiert):
// die Seed-Ausgabe druckt ihn einmalig auf stdout (ADR 0035 Punkt 7). Jeder Hauptzustand wird mit axe
// (WCAG A/AA, 2.1/2.2) geprüft. Keine festen Wartezeiten — nur web-first-Assertions.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedPerson {
  readonly displayName: string;
  readonly role: 'owner' | 'annahme';
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly people: readonly SeedPerson[];
}

// Setzt die Test-DB neu und liest den Geräte-Code und die Personen-PINs aus der Ausgabe.
function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());

  const people: SeedPerson[] = [];
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}(owner|annahme)\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    const displayName = match?.[1];
    const role = match?.[2];
    const pin = match?.[3];
    // Explizite Prüfung statt `as`: so ist `role` ohne Cast auf 'owner' | 'annahme' verengt.
    if (displayName === undefined || pin === undefined) continue;
    if (role !== 'owner' && role !== 'annahme') continue;
    people.push({ displayName, role, pin });
  }
  // Der Geräte-Code steht allein auf einer Zeile (base64url, 32 Byte ≈ 43 Zeichen).
  const codeLine = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (people.length < 2) throw new Error('zu wenige Personen in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), people };
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

// Richtet das Tablet über den Einrichtungsbildschirm ein (Code einfügen) und wartet auf die Personenliste.
async function setUpDevice(page: Page, deviceCode: string): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Ein Fehlversuch, der auf das ENDE des Versuchs wartet: erst wenn die Antwort da ist, leert die
// Oberfläche die PIN und ist nicht mehr am Absenden — dann (und nur dann) steht der „mindestens 4
// Ziffern"-Hinweis. Darauf warten, bevor der nächste Versuch tippt — sonst läuft das Tippen mit dem
// noch laufenden Login-Ergebnis um dieselbe PIN (eine Ziffer ginge verloren).
async function wrongAttempt(page: Page): Promise<void> {
  await enterPin(page, '0000');
  await expect(page.getByText(/mindestens 4 Ziffern/i)).toBeVisible();
}

let seed: SeedData;
let happy: SeedPerson;
let locked: SeedPerson;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Anmelden', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
    const counters = seed.people.filter((person) => person.role === 'annahme');
    // Eigene Person für den Sperr-Pfad, damit der Glückspfad nicht gesperrt wird.
    const [first, second] = counters;
    if (first === undefined || second === undefined) {
      throw new Error('mindestens zwei Annahme-Personen nötig');
    }
    happy = first;
    locked = second;
  });

  test('ohne Code: Einrichtungsbildschirm statt Personenliste (axe)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeHidden();
    await expectNoAxeViolations(page);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`falscher Code: der Server lehnt ihn beim Absenden ab, der richtige geht danach mit Leerzeichen (axe, ${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto('/');
      const field = page.getByRole('textbox', { name: 'Geräte-Code' });
      await field.fill('kein-echter-code-erfunden');
      await page.getByRole('button', { name: 'Einrichten' }).click();

      await expect(
        page.getByRole('alert').getByText(/Dieser Geräte-Code gilt nicht/),
      ).toBeVisible();
      await expect(field).toHaveValue('kein-echter-code-erfunden');
      await expect(field).toBeFocused();
      expect(await page.evaluate(() => localStorage.length)).toBe(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await expectNoAxeViolations(page);

      const half = Math.floor(seed.deviceCode.length / 2);
      await field.fill(` ${seed.deviceCode.slice(0, half)} ${seed.deviceCode.slice(half)} `);
      await page.getByRole('button', { name: 'Einrichten' }).click();
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(tileOf(page, happy)).toBeVisible();
    });

    test(`gesperrtes Gerät: ganzseitig „nicht eingerichtet“, der Knopf führt zurück zum Einrichten (axe, ${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await setUpDevice(page, seed.deviceCode);
      // Der Server kennt den Code ab jetzt nicht mehr, wie nach einer Sperre im Inhaber-Bereich.
      await page.route('**/api/auth/people', (route) =>
        route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'unauthorized' }),
        }),
      );
      await page.reload();
      await page.getByRole('button', { name: /^Annahme/ }).click();
      await expect(
        page.getByRole('heading', { name: /nicht als Annahme-Gerät eingerichtet/i }),
      ).toBeVisible();
      await expectNoAxeViolations(page);

      await page.unroute('**/api/auth/people');
      await page.getByRole('button', { name: 'Tablet einrichten' }).click();
      await expect(page.getByRole('heading', { name: 'Tablet einrichten' })).toBeFocused();
      await page.getByRole('textbox', { name: 'Geräte-Code' }).fill(seed.deviceCode);
      await page.getByRole('button', { name: 'Einrichten' }).click();
      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
    });

    test(`Code nicht prüfbar: weiter zur Bereichswahl mit Hinweis (axe, ${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.route('**/api/auth/people', (route) => route.abort());
      await page.goto('/');
      await page.getByRole('textbox', { name: 'Geräte-Code' }).fill(seed.deviceCode);
      await page.getByRole('button', { name: 'Einrichten' }).click();

      await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeFocused();
      await expect(
        page.getByRole('group', { name: 'Geräte-Code gespeichert, aber noch nicht geprüft.' }),
      ).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }

  test('einrichten, anmelden, Neuladen bleibt angemeldet, abmelden (axe je Zustand)', async ({
    page,
  }) => {
    await setUpDevice(page, seed.deviceCode);
    await expectNoAxeViolations(page); // Personenliste

    const tile = page.getByRole('button', {
      name: new RegExp(happy.displayName.replace(/[()]/g, '\\$&'), 'i'),
    });
    await tile.click();
    await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
    await expectNoAxeViolations(page); // PIN-Feld

    await enterPin(page, happy.pin);
    await expect(page.getByRole('button', { name: /Abmelden/i })).toBeVisible();
    // Die angemeldete Person steht in der Navigationsleiste, nicht im Kopf (Prototyp annahme-uebersicht).
    await expect(
      page
        .getByRole('navigation', { name: 'Ansichten' })
        .getByRole('button', { name: new RegExp(happy.displayName.replace(/[()]/g, '\\$&')) }),
    ).toBeVisible();
    await expectNoAxeViolations(page); // angemeldete Hülle

    // Neuladen: die Anmeldung übersteht es (dauerhaftes Cookie, ADR 0037 D3).
    await page.reload();
    await expect(page.getByRole('button', { name: /Abmelden/i })).toBeVisible();

    // Die Person in der Leiste öffnet den Personenwechsel: Hinweis, Leiste, Weg zurück ohne Abmelden.
    const nav = page.getByRole('navigation', { name: 'Ansichten' });
    await nav.getByRole('button', { name: /Person wechseln oder abmelden/ }).click();
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
    await expect(page.getByText(/ist angemeldet seit/)).toBeVisible();
    await expectNoAxeViolations(page); // Personenwechsel
    await nav.getByRole('link', { name: 'Bestellungen' }).click();
    await expect(page.getByRole('heading', { name: 'Offene Bestellungen' })).toBeAttached();

    // Abmelden geht über den Personenwechsel und führt zur Personenliste ohne Leiste.
    await nav.getByRole('button', { name: /Person wechseln oder abmelden/ }).click();
    await page.getByRole('button', { name: `${happy.displayName} abmelden` }).click();
    await expect(page.getByRole('navigation', { name: 'Ansichten' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
  });

  function tileOf(page: Page, person: SeedPerson) {
    return page.getByRole('button', {
      name: new RegExp(person.displayName.replace(/[()]/g, '\\$&'), 'i'),
    });
  }

  test('dunkles Thema: axe über Einrichten, Personenliste, PIN-Feld und Hülle', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
    await expectNoAxeViolations(page); // Einrichten (dunkel)

    await page.getByRole('textbox').fill(seed.deviceCode);
    await page.getByRole('button', { name: /einrichten/i }).click();
    await page.getByRole('button', { name: /^Annahme/ }).click();
    await expect(page.getByRole('heading', { name: /Wer arbeitet jetzt/i })).toBeVisible();
    await expectNoAxeViolations(page); // Personenliste (dunkel)

    await tileOf(page, happy).click();
    await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
    await expectNoAxeViolations(page); // PIN-Feld (dunkel)

    await enterPin(page, happy.pin);
    await expect(page.getByRole('button', { name: /Abmelden/i })).toBeVisible();
    await expectNoAxeViolations(page); // angemeldete Hülle (dunkel)
  });

  test('Leerzustand „niemand angelegt": axe', async ({ page }) => {
    // Personenliste leer: über eine abgefangene Antwort deterministisch erreicht.
    await page.route('**/api/auth/people', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ people: [] }),
      }),
    );
    await setUpDevice(page, seed.deviceCode);
    await expect(page.getByText(/Noch niemand angelegt/i)).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('Ladefehler der Personenliste: axe', async ({ page }) => {
    await page.route('**/api/auth/people', (route) => route.abort());
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
    await page.getByRole('textbox').fill(seed.deviceCode);
    await page.getByRole('button', { name: /einrichten/i }).click();
    await page.getByRole('button', { name: /^Annahme/ }).click();
    await expect(page.getByRole('button', { name: /Erneut versuchen/i })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('abgelaufene Sitzung: axe', async ({ page }) => {
    await setUpDevice(page, seed.deviceCode);
    await tileOf(page, happy).click();
    await enterPin(page, happy.pin);
    await expect(page.getByRole('button', { name: /Abmelden/i })).toBeVisible();

    // Sitzung läuft ab: der Server antwortet ab jetzt 401 auf /api/session; die Rückkehr ans Tablet
    // (Fenster-Fokus) prüft neu und landet auf der Anmeldeseite mit Hinweis.
    await page.route('**/api/session', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unauthorized' }),
      }),
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText(/Bitte neu anmelden/i)).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test('schmal (360 px): confirm_code bricht die Knöpfe um, kein waagerechtes Scrollen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    // Code einrichten, dann mit einem abweichenden Link-Code neu laden → Nachfrage-Fläche. Ein reiner
    // Fragmentwechsel lädt nicht neu, darum danach reload(), damit die App das Fragment frisch liest.
    await setUpDevice(page, seed.deviceCode);
    await page.goto('/#token=ein-anderer-geraete-code-erfunden');
    await page.reload();
    await expect(page.getByRole('heading', { name: /übernehmen/i })).toBeVisible();

    const noHScroll = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(noHScroll, 'kein waagerechtes Scrollen bei 360 px').toBe(true);
    await expectNoAxeViolations(page);
  });

  test('falsche PIN zeigt Hinweis; zu viele Versuche führen zur Sperre', async ({ page }) => {
    await setUpDevice(page, seed.deviceCode);

    const tile = page.getByRole('button', {
      name: new RegExp(locked.displayName.replace(/[()]/g, '\\$&'), 'i'),
    });
    await tile.click();
    await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();

    // Einmal falsch: „PIN stimmt nicht.“ ohne Restversuche.
    await wrongAttempt(page);
    await expect(page.getByRole('alert')).toContainText(/PIN stimmt nicht/i);
    await expect(page.getByRole('alert')).toContainText(/Nach 5 falschen Versuchen/);

    // Weiter falsch bis zur Sperre (ADR 0025: 5 Fehlversuche, Sperre beim nächsten Versuch danach).
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await wrongAttempt(page);
    }
    await enterPin(page, '0000');
    await expect(page.getByRole('alert')).toContainText(/Zu viele falsche Versuche/);
    await expect(page.getByRole('alert')).toContainText(/Anmelden ist gesperrt/);

    // Ziffern und „Anmelden“ sind erkennbar gesperrt, bleiben aber fokussierbar (nie stumm deaktiviert).
    const keys = page.getByRole('group', { name: 'Ziffernfeld' });
    await expect(keys.getByRole('button', { name: '5', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Anmelden', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expectNoAxeViolations(page);
  });
});
