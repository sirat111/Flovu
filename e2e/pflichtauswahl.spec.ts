import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Cookie, type Locator, type Page } from '@playwright/test';

// Pflicht-Auswahl am Gericht (ADR 0055) im echten Browser gegen den echten Server: Die Pasta öffnet beim Aufnehmen
// das Blatt mit der Nudelsorte oben, ohne Wahl ist „Weiter“ gesperrt, mit „Rigatoni“ geht die Bestellung hinaus, und
// das Detail nennt „…, Rigatoni“. Bei 1280 × 800 passt das Blatt oder scrollt in sich. Testdaten aus `pnpm seed`:
// „21 Pasta della Casa (erfunden)“, Größe „normal“, Nudelsorte Spaghetti, Rigatoni, Tagliatelle (+0,50 €). Keine
// festen Wartezeiten. Rufnummer und Name erfunden.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const PASTA = '21 Pasta della Casa (erfunden)';

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trimEnd());
  let displayName: string | undefined;
  let pin: string | undefined;
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    displayName = match[1];
    pin = match[2];
    break;
  }
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Seed-Ausgabe nicht lesbar');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

// Sitzung des ersten Anmeldens dieser Datei: Jedes neue Anmelden liefe in die Anmelde-Drossel (ADR 0036).
let sessionCookies: Cookie[] | undefined;

async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

async function expectInView(page: Page, locator: Locator, what: string): Promise<void> {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  expect(box, `${what} hat eine Fläche`).not.toBeNull();
  if (box === null || viewport === null) return;
  expect(box.y, `${what} oben im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${what} unten im Bild`).toBeLessThanOrEqual(viewport.height);
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test.describe('Annahme · Pflicht-Auswahl am Gericht', () => {
  test('Pasta: Wahl im Blatt, ohne Wahl gesperrt, mit Rigatoni angelegt, das Detail nennt sie', async ({
    page,
  }) => {
    await signIn(page, seed);
    const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await group.getByRole('button', { name: /Abholung/ }).click();
    await expect(page).toHaveURL(/\/neu$/);
    await page
      .getByRole('group', { name: 'Kategorie' })
      .getByRole('button', { name: 'Pasta' })
      .click();
    await page
      .getByRole('tabpanel')
      .getByRole('button', { name: new RegExp(`^${PASTA.replace(/[()]/g, '\\$&')}, normal `) })
      // Ein Doppeltipp: Der erste nimmt auf und öffnet das Blatt, der zweite landet darin und wählt nichts.
      .dblclick();
    // Das Blatt öffnet mit der Wahl oben; der zweite Tipp hat nichts gewählt, und es gibt genau eine Position.
    const choice = sheet(page).getByRole('radiogroup', { name: 'Nudelsorte' });
    await expect(choice).toBeVisible();
    await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(ticket(page).getByRole('button', { name: /: Extras und Notiz$/ })).toHaveCount(1);
    await expect(sheet(page).getByText('Bitte Nudelsorte wählen.')).toBeVisible();
    // Bei 1280 × 800 passt das Blatt: „Fertig“ steht im Bild, die Wahl auch.
    await expectInView(page, sheet(page).getByRole('button', { name: 'Fertig' }), 'Fertig');
    await expectInView(page, choice, 'Wahl');

    await sheet(page).getByRole('button', { name: 'Fertig' }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(ticket(page)).toContainText('Nudelsorte wählen');
    const next = ticket(page).getByRole('button', { name: /^Weiter/ });
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    // Gesperrt heißt: der Klick bleibt ohne Wirkung (Playwright klickt ein aria-disabled-Ziel sonst nicht).
    await next.dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Kunde' })).toBeHidden();

    await ticket(page)
      .getByRole('button', { name: /: Extras und Notiz$/ })
      .click();
    // Tastatur nach APG: Tab auf die Gruppe, Enter wählt nicht, die Leertaste schon, der Pfeil wechselt.
    await expect(sheet(page).getByRole('heading', { name: 'Nudelsorte' })).toBeFocused();
    await page.keyboard.press('Tab');
    const spaghetti = sheet(page).getByRole('radio', { name: 'Spaghetti' });
    await expect(spaghetti).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(spaghetti).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Space');
    await expect(spaghetti).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(sheet(page).getByRole('radio', { name: 'Rigatoni' })).toBeFocused();
    await expect(sheet(page).getByRole('radio', { name: 'Rigatoni' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await sheet(page).getByRole('button', { name: 'Fertig' }).click();
    await expect(ticket(page)).toContainText(`${PASTA}, normal, Rigatoni`);
    await expect(ticket(page)).not.toContainText('Nudelsorte wählen');

    await page.getByRole('textbox', { name: /^Rufnummer/ }).fill('+49 30 23125 721');
    await ticket(page)
      .getByRole('button', { name: /^Weiter: Kunde$/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Kunde' })).toBeVisible();
    await page.getByRole('textbox', { name: /^Name/ }).fill('Pastaprobe (erfunden)');
    const created = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Bestellung anlegen' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const body: unknown = await response.json();
    const orderId: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'order_id') : undefined;
    const orderNumber: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'order_number') : undefined;
    if (typeof orderId !== 'string' || typeof orderNumber !== 'string') {
      throw new Error('Antwort ohne Bestellung');
    }
    await expect(page.getByRole('heading', { name: /^Bestellung .+ angelegt$/ })).toBeVisible();

    await page.goto(`/?order=${orderId}`);
    const detail = page.getByRole('dialog', { name: `Bestellung ${orderNumber}` });
    const positions = detail.getByRole('list', { name: 'Positionen' });
    await expect(positions).toContainText(`${PASTA}, normal, Rigatoni`);
    await expect(positions).not.toContainText('+ Rigatoni');
  });
});
