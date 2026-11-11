import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Ein Gericht mit Preisen je Größe in eine andere Kategorie umhängen, im echten Browser gegen den echten Server (ADR
// 0054 Nachtrag): Der Inhaber legt in „Pasta“ die Größe „Klein“ an und hängt „Pizza Funghi“ (klein 8,50 €, groß
// 11,50 €) dorthin. Der Server meldet, dass „groß“ wegfiele; erst nach der Rückfrage wechselt das Gericht, „klein“ geht
// als „Klein“ mit. Testdaten aus `pnpm seed`. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const DISH = 'Pizza Funghi (erfunden)';

interface Seed {
  readonly link: string;
  readonly owner: { readonly name: string };
}

function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  for (const line of lines) {
    const match = /^(.*\S)\s{2,}owner\s+PIN\s+(\d{4,6})$/.exec(line);
    if (match?.[1] !== undefined) return { link, owner: { name: match[1] } };
  }
  throw new Error('kein Inhaber in der Seed-Ausgabe');
}

function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

async function signInAsOwner(page: Page, seed: Seed): Promise<void> {
  await page.goto(seed.link);
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
  await page.getByRole('button', { name: /^Inhaber/ }).click();
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(seed.owner.name)) }).click();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('Inhaberbereich: Gericht mit Größenpreisen umhängen', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('fragt nach, was wegfällt, und hängt danach um', async ({ page }) => {
    await signInAsOwner(page, seed);
    await page
      .getByRole('region', { name: 'Einstellen' })
      .getByRole('link', { name: /^Speisekarte/ })
      .click();

    // In Pasta eine Größe „Klein“ anlegen: das Gegenstück zu „klein“ der Pizza.
    await page.getByRole('button', { name: 'Kategorien' }).click();
    await sheet(page)
      .getByRole('button', { name: /^Größen.*: Pasta$/ })
      .click();
    await sheet(page).getByLabel('Neue Größe').fill('Klein');
    await sheet(page).getByRole('button', { name: 'Anlegen' }).click();
    await expect(sheet(page).getByText('Klein', { exact: true })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Zurück' }).click();
    await sheet(page).getByRole('button', { name: 'Zurück' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page
      .getByRole('button', { name: new RegExp(`^Bearbeiten\\s*: ${escapeForRegExp(DISH)}`) })
      .click();
    await expect(sheet(page).getByRole('heading', { name: DISH })).toBeVisible();
    await sheet(page).locator('summary').filter({ hasText: 'Name, Nummer und Kategorie' }).click();
    await sheet(page)
      .getByRole('group', { name: 'Kategorie' })
      .getByRole('button', { name: 'Pasta', exact: true })
      .click();
    await expect(
      sheet(page).getByRole('textbox', { name: 'Groß in €', exact: true }),
    ).toHaveAttribute('readonly', '');
    await sheet(page).getByRole('button', { name: 'Speichern' }).click();

    const question = sheet(page).getByRole('group', { name: 'Nach Pasta wechseln?' });
    await expect(question).toContainText('Geht mit: klein, 8,50');
    await expect(question).toContainText('Fällt weg: groß, 11,50');
    await expect(question.getByRole('button', { name: 'Wechseln, Preis entfernen' })).toBeFocused();
    await expectNoAxeViolations(page);
    // Dunkel: erst prüfen, wenn der Farbwechsel ausgeblendet ist (laufende Übergänge zeigen Zwischenfarben).
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() =>
      document.getAnimations().every((animation) => animation.playState !== 'running'),
    );
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'light' });

    await question.getByRole('button', { name: 'Wechseln, Preis entfernen' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const pasta = page.getByRole('region', { name: 'Pasta' });
    await expect(pasta).toContainText(DISH);
    await expect(pasta).toContainText('Klein 8,50');
    await expect(page.getByRole('region', { name: 'Pizza' })).not.toContainText(DISH);
  });
});
