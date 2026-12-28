import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectContrast, expectReallyVisible } from './sichtbarkeit.js';
// Baut die Adresse eines Auftritts im Lauf (`http://<host>:<E2E-Port + 2>`). Liegt noch nicht vor: Das Playwright-Projekt
// `website` und der Website-Server entstehen erst nach dieser Spec, deshalb ist sie beim Schreiben rot.
import { siteUrl } from '../tools/e2e/site-env.mjs';

// Die Restaurant-Website zeigt dieselbe Karte unter zwei verschieden gestalteten Auftritten; eine Adresse ohne Auftritt
// bekommt die neutrale Fehlseite (ADR 0077, ADR 0078). Geprüft wird je Auftritt über die Klassen und Rollen der
// gemeinsamen Bausteine, nie über Eigenheiten eines Auftritts. Beide Adressen zeigen in den Testdaten auf dasselbe
// Test-Restaurant (zwei Auftritte, eine Karte); Chromium löst `*.localhost` auf den eigenen Rechner auf. Keine festen
// Wartezeiten, keine Reihenfolge zwischen den Fällen. Der öffentliche Karten-Leseweg ist je Absender gebremst und die
// Website ist im Lauf ein einziger Absender: je Auftritt wird die Startseite nur einmal geladen; die Rechtstexte holen
// keine Karte, und die schmale Breite stellt nur das Fenster um, ohne neu zu laden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

// Dieselben WCAG-Marken wie `zoom-kontrast.spec.ts`.
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Ein Betrag mit zwei Nachkommastellen und Euro; `\s` fängt auch das geschützte Leerzeichen.
const PRICE = /\d+,\d{2}\s*€/;

// Ein schmales Fenster neben der Standard-Breite: ein Auftritt wechselt hier den Aufbau.
const NARROW = { width: 375, height: 800 } as const;

// Ordner unter `apps/site/auftritte/` und die Adresse, unter der der Auftritt im Lauf erscheint. Der letzte Fall hält
// diese Liste gegen das Dateisystem, damit ein dritter Auftritt nicht ungeprüft bleibt.
const AUFTRITTE = [
  { folder: 'beispiel-lumen', host: 'beispiel-lumen.localhost' },
  { folder: 'beispiel-funke', host: 'beispiel-funke.localhost' },
] as const;

// Eine Adresse, die kein Auftritt nennt: neutrale Fehlseite mit 404.
const UNKNOWN_HOST = 'unbekannt.localhost';

// Hält jede Anfrage an einen fremden Ursprung fest (nur der Ursprung, kein Pfad). Vor dem ersten `goto` anhängen.
function trackForeignOrigins(page: Page, origin: string): string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (url.origin !== origin) foreign.push(url.origin);
  });
  return foreign;
}

// Kein Verstoß und kein ungewisser Kontrast: axe meldet einen Kontrast als `incomplete`, wenn es die Fläche nicht
// bestimmen konnte; das darf nicht vorkommen und nennt sonst die betroffenen Selektoren.
async function expectNoAxeTrouble(page: Page, state: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations, `axe: ${state}`).toEqual([]);
  const unsureContrast = results.incomplete.find((entry) => entry.id === 'color-contrast');
  const targets = (unsureContrast?.nodes ?? []).flatMap((node) =>
    node.target.map((selector) =>
      Array.isArray(selector) ? selector.join(' ') : String(selector),
    ),
  );
  expect(targets, `axe konnte den Kontrast nicht bestimmen: ${state}`).toEqual([]);
}

// Kopf, Fuß und Kategorie-Links tragen Kontrast gegen den gezeichneten Hintergrund; die Rechtslinks und je Gericht die
// Allergen-Zeile sind wirklich sichtbar. Läuft in beiden Breiten, ohne die Karte neu zu holen.
async function checkVisibleParts(page: Page, dishCount: number): Promise<void> {
  await expectContrast(page.locator('.wortmarke'), 'Wortmarke im Kopf');
  const footerLinks = page.locator('.fuss a');
  const footerCount = await footerLinks.count();
  expect(footerCount, 'Links im Fuß vorhanden').toBeGreaterThan(0);
  for (let index = 0; index < footerCount; index += 1) {
    await expectContrast(footerLinks.nth(index), `Fuß-Link ${index + 1}`);
  }

  // Die Kategorie-Navigation steht nur bei mehr als einer Kategorie; die Testdaten haben mehrere, deshalb ist hier
  // mindestens ein Link da.
  const categoryLinks = page.locator('.kategorien a');
  const categoryCount = await categoryLinks.count();
  expect(categoryCount, 'Kategorie-Links vorhanden').toBeGreaterThan(0);
  for (let index = 0; index < categoryCount; index += 1) {
    await expectContrast(categoryLinks.nth(index), `Kategorie-Link ${index + 1}`);
  }

  await expectReallyVisible(
    page.getByRole('link', { name: 'Impressum', exact: true }),
    'Link Impressum',
  );
  await expectReallyVisible(
    page.getByRole('link', { name: 'Datenschutz', exact: true }),
    'Link Datenschutz',
  );
  const allergens = page.locator('.allergene');
  await expect(allergens, 'je Gericht eine Allergen-Zeile').toHaveCount(dishCount);
  for (let index = 0; index < dishCount; index += 1) {
    await expectReallyVisible(allergens.nth(index), `Allergen-Zeile ${index + 1}`);
  }
}

// Setzt die Test-DB neu, damit beide Adressen auf dasselbe Test-Restaurant mit seiner Karte zeigen. Welche Karte das
// ist, bestimmt `pnpm seed` (apps/api/seed); der Lauf startet den Website-Server gegen den API-Server des Laufs.
test.beforeAll(() => {
  execSync('pnpm seed', { cwd: repoRoot, stdio: 'ignore' });
});

for (const { host } of AUFTRITTE) {
  test.describe(`website presence ${host}`, () => {
    test('start page shows the live menu, keeps the mandatory parts visible in both widths, holds contrast, loads nothing external', async ({
      page,
    }) => {
      const base = siteUrl(host, process.env);
      const origin = new URL(base).origin;
      const foreignOrigins = trackForeignOrigins(page, origin);

      const response = await page.goto(`${base}/`);
      expect(response?.status(), 'Startseite 200').toBe(200);

      // Genau eine h1 und die Karte mit mindestens einem Gericht und einem Preis des Test-Restaurants.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      const dishes = page.locator('.gericht');
      const dishCount = await dishes.count();
      expect(dishCount, 'mindestens ein Gericht').toBeGreaterThan(0);
      await expect(page.locator('.preise td').filter({ hasText: PRICE }).first()).toBeVisible();

      // Die Rechtslinks zeigen auf ihre Pfade.
      const impressum = page.getByRole('link', { name: 'Impressum', exact: true });
      const datenschutz = page.getByRole('link', { name: 'Datenschutz', exact: true });
      await expect(impressum).toHaveAttribute('href', '/impressum');
      await expect(datenschutz).toHaveAttribute('href', '/datenschutz');

      // Standard-Breite: Kontraste und wirklich sichtbare Pflichtteile, dann axe ohne Verstoß und ohne ungewissen
      // Kontrast.
      await checkVisibleParts(page, dishCount);
      await expectNoAxeTrouble(page, `Startseite ${host}`);

      // Nichts von außen, kein Cookie.
      expect(foreignOrigins, 'keine Anfrage an einen anderen Ursprung').toEqual([]);
      expect(await page.context().cookies(), 'kein Cookie nach dem Laden').toEqual([]);

      // Schmal: nur das Fenster umstellen (kein neuer Abruf). Dieselben Pflichtteile und Kontraste erneut und kein
      // waagerechtes Rollen.
      await page.setViewportSize({ width: NARROW.width, height: NARROW.height });
      await checkVisibleParts(page, dishCount);
      const noOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(noOverflow, 'kein waagerechtes Rollen bei 375 px').toBe(true);
    });

    test('legal pages answer 200 with a single h1, keep the legal links visible, pass axe, load nothing external', async ({
      page,
    }) => {
      const base = siteUrl(host, process.env);
      const origin = new URL(base).origin;
      const foreignOrigins = trackForeignOrigins(page, origin);

      for (const path of ['/impressum', '/datenschutz'] as const) {
        const response = await page.goto(`${base}${path}`);
        expect(response?.status(), `${path} 200`).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

        // Die Rechtslinks sind auch auf den Rechtstext-Seiten selbst wirklich sichtbar.
        await expectReallyVisible(
          page.getByRole('link', { name: 'Impressum', exact: true }),
          `Link Impressum auf ${path}`,
        );
        await expectReallyVisible(
          page.getByRole('link', { name: 'Datenschutz', exact: true }),
          `Link Datenschutz auf ${path}`,
        );

        await expectNoAxeTrouble(page, `${host}${path}`);
        expect(await page.context().cookies(), `kein Cookie auf ${path}`).toEqual([]);
      }
      expect(
        foreignOrigins,
        'keine Anfrage an einen anderen Ursprung auf den Rechtstext-Seiten',
      ).toEqual([]);
    });
  });
}

test('unknown host gives the neutral error page: 404, no brand, no legal links, address not echoed, nothing external', async ({
  page,
}) => {
  const base = siteUrl(UNKNOWN_HOST, process.env);
  const origin = new URL(base).origin;
  const foreignOrigins = trackForeignOrigins(page, origin);

  const response = await page.goto(`${base}/`);
  expect(response?.status(), 'unbekannte Adresse 404').toBe(404);

  await expect(page.getByRole('heading', { level: 1, name: /nicht verfügbar/i })).toBeVisible();
  // Keine Marke: weder das Markenblatt noch die Wortmarke.
  await expect(page.locator('link[href="/marke.css"]')).toHaveCount(0);
  await expect(page.locator('.wortmarke')).toHaveCount(0);
  // Keine Links zu den Rechtstexten (es gibt sie unter dieser Adresse nicht).
  await expect(page.getByRole('link', { name: 'Impressum', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Datenschutz', exact: true })).toHaveCount(0);
  // Die Adresse steht nirgends auf der Seite (kein Echo).
  expect(await page.content()).not.toContain(UNKNOWN_HOST);

  await expectNoAxeTrouble(page, 'neutrale Fehlseite');

  // Auch die Fehlseite holt nichts von außen und setzt kein Cookie.
  expect(foreignOrigins, 'keine Anfrage an einen anderen Ursprung auf der Fehlseite').toEqual([]);
  expect(await page.context().cookies(), 'kein Cookie auf der Fehlseite').toEqual([]);
});

test('every folder under apps/site/auftritte is covered by this spec', () => {
  const folderPath = fileURLToPath(new URL('../apps/site/auftritte', import.meta.url));
  const folders = readdirSync(folderPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const covered = AUFTRITTE.map((auftritt) => auftritt.folder).sort();
  expect(folders, 'ein Auftritt-Ordner ohne eigene Prüfung').toEqual(covered);
});
