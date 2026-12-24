import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

// Nach einer Auslieferung läuft auf dem Tablet noch eine Weile die alte Fassung der App, während der Server schon
// Felder schickt, die sie nicht kennt (ADR 0025, Nachtrag zur Antwort-Seite). Hier bekommt die echte App im Browser
// jede JSON-Antwort des echten Servers mit einem zusätzlichen Feld an jedem Objekt und muss arbeiten wie sonst:
// anmelden, Liste laden, Bestellblatt öffnen, „Neue Bestellung“ öffnen. Geräte-Code und PIN kommen aus den Testdaten.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const person = lines
    .map((line) => /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line))
    .find((match) => match !== null);
  const deviceCode = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line));
  const displayName = person?.[1];
  const pin = person?.[2];
  if (deviceCode === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Geräte-Code oder Annahme-Person nicht in den Testdaten gefunden');
  }
  return { deviceCode, displayName, pin };
}

// Hängt an jedes Objekt, auf jeder Tiefe, ein Feld, das die App nicht kennt.
function withUnknownFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withUnknownFields);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).map(([key, inner]) => [key, withUnknownFields(inner)]);
  return { ...Object.fromEntries(entries), added_by_newer_server: { any: ['thing'] } };
}

// Zählt die veränderten Antworten je Pfad, damit der Test nicht still am Server vorbeiläuft.
async function serveAsNewerServer(page: Page): Promise<Set<string>> {
  const changed = new Set<string>();
  await page.route('**/api/**', async (route) => {
    // Die offene Leitung der Live-Meldung endet nie und trägt keine Felder.
    if (new URL(route.request().url()).pathname === '/api/live/stream') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const type = response.headers()['content-type'] ?? '';
    if (!type.includes('application/json')) {
      await route.fulfill({ response });
      return;
    }
    const body: unknown = JSON.parse(await response.text());
    changed.add(new URL(route.request().url()).pathname);
    await route.fulfill({ response, body: JSON.stringify(withUnknownFields(body)) });
  });
  return changed;
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

test('die App arbeitet weiter, wenn der Server Felder schickt, die sie nicht kennt', async ({
  page,
}) => {
  const changed = await serveAsNewerServer(page);

  await page.goto('/');
  await page.getByRole('textbox').fill(seed.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(seed.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of seed.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();

  // Die Liste steht, mit Bestellungen.
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  const open = page.getByRole('button', { name: /^Bestellung .+ öffnen$/ }).first();
  await expect(open).toBeVisible();
  expect(changed.has('/api/orders')).toBe(true);

  // Das Bestellblatt öffnet.
  const label = ((await open.textContent()) ?? '').trim();
  const orderNumber = /^Bestellung (.+) öffnen$/.exec(label)?.[1] ?? '';
  await open.click();
  const sheet = page.getByRole('dialog', { name: `Bestellung ${orderNumber}` });
  await expect(sheet.getByRole('heading', { name: `Bestellung ${orderNumber}` })).toBeVisible();
  await expect(sheet.getByText(/^(Summe|Gesamtpreis von Hand)$/).first()).toBeVisible();
  expect([...changed].some((path) => /^\/api\/orders\/[0-9a-f-]{36}$/.test(path))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // „Neue Bestellung“ öffnet mit der Karte.
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  await group.getByRole('button', { name: /Abholung/ }).click();
  await expect(page).toHaveURL(/\/neu$/);
  await expect(page.getByRole('group', { name: 'Kategorie' })).toBeVisible();
  expect(changed.has('/api/menu')).toBe(true);

  // Anfragen im Hintergrund dürfen beim Abbau noch unterwegs sein.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
