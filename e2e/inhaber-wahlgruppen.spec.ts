import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

// Pflicht-Auswahl pflegen im echten Browser gegen den echten Server (ADR 0055): Der Inhaber legt an einer Pasta die
// Wahlgruppe „Nudelsorte“ mit Spaghetti (ohne Aufpreis) und Rigatoni (+0,50 €) an; die Annahme kann die Pasta danach
// nur mit gewählter Sorte aufnehmen, und die Summe vom Server enthält den Aufpreis. Testdaten aus `pnpm seed`:
// „20 Spaghetti Bolognese (erfunden)“, Größe „normal“ 9,50 €, ohne Wahlgruppe. Keine festen Wartezeiten.

test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NEW_PIN = '4826';
const DISH = 'Spaghetti Bolognese (erfunden)';
const DISH_CENTS = 950;
const RIGATONI_CENTS = 50;

interface Seed {
  readonly link: string;
  readonly counter: { readonly name: string; readonly pin: string };
  readonly owner: { readonly name: string };
}

function seedAndRead(): Seed {
  const out = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' });
  const lines = out.split('\n').map((line) => line.trim());
  const link = lines.find((line) => line.startsWith('/einladung#t='));
  if (link === undefined) throw new Error('Einrichtungs-Link nicht in der Seed-Ausgabe gefunden');
  const person = (role: 'owner' | 'annahme') => {
    for (const line of lines) {
      const match = new RegExp(`^(.*\\S)\\s{2,}${role}\\s+PIN\\s+(\\d{4,6})$`).exec(line);
      if (match?.[1] !== undefined && match[2] !== undefined) {
        return { name: match[1], pin: match[2] };
      }
    }
    throw new Error(`keine Person mit Rolle ${role} in der Seed-Ausgabe`);
  };
  return { link, counter: person('annahme'), owner: person('owner') };
}

function escapeForRegExp(text: string): string {
  return text.replace(/[()]/g, '\\$&');
}

async function tapDigits(page: Page, pin: string): Promise<void> {
  const keys = page.getByRole('group', { name: 'Ziffernfeld' });
  for (const digit of pin) await keys.getByRole('button', { name: digit, exact: true }).click();
}

async function setUpDevice(page: Page, seed: Seed): Promise<void> {
  await page.goto(seed.link);
  await expect(page.getByRole('heading', { name: 'Wähle deine PIN' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await expect(page.getByRole('heading', { name: 'PIN noch einmal' })).toBeVisible();
  await tapDigits(page, NEW_PIN);
  await page.getByRole('button', { name: 'Einrichten' }).click();
  await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();
}

async function signInAs(page: Page, person: string, pin: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(escapeForRegExp(person)) }).click();
  await tapDigits(page, pin);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

function sheet(page: Page): Locator {
  return page.getByRole('dialog');
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('Inhaberbereich: Pflicht-Auswahl pflegen', () => {
  let seed: Seed;

  test.beforeEach(() => {
    seed = seedAndRead();
  });

  test('angelegte Nudelsorte wirkt in der Annahme: nur mit Wahl, Aufpreis in der Summe', async ({
    page,
  }) => {
    await setUpDevice(page, seed);
    await page.getByRole('button', { name: /^Inhaber/ }).click();
    await signInAs(page, seed.owner.name, NEW_PIN);
    await expect(page.getByRole('heading', { name: 'Übersicht', level: 1 })).toBeVisible();
    await page
      .getByRole('region', { name: 'Einstellen' })
      .getByRole('link', { name: /^Speisekarte/ })
      .click();
    await page
      .getByRole('button', { name: new RegExp(`^Bearbeiten\\s*: ${escapeForRegExp(DISH)}`) })
      .click();
    await expect(sheet(page).getByRole('heading', { name: DISH })).toBeVisible();
    await sheet(page)
      .locator('summary')
      .filter({ hasText: /^Pflicht-Auswahl \(0\)$/ })
      .click();

    await sheet(page).getByRole('button', { name: 'Wahlgruppe anlegen' }).click();
    await sheet(page).getByLabel('Name der Wahlgruppe').fill('Nudelsorte');
    await sheet(page).getByLabel('Option 1', { exact: true }).fill('Spaghetti');
    await sheet(page).getByLabel('Option 2', { exact: true }).fill('Rigatoni');
    await sheet(page).getByLabel('Aufpreis in €: Option 2').fill('0,50');
    await expectNoAxeViolations(page);
    await sheet(page).getByRole('button', { name: 'Gruppe speichern' }).click();
    const group = sheet(page).getByRole('group', { name: 'Nudelsorte' });
    await expect(group).toContainText('Spaghetti');
    await expect(group).toContainText('ohne Aufpreis');
    await expect(group).toContainText('Rigatoni');
    await expect(group).toContainText('+0,50');
    await expect(
      group.getByRole('button', { name: /^Entfernen\s*: Rigatoni/ }),
    ).not.toHaveAttribute('aria-disabled', 'true');
    await expectNoAxeViolations(page);
    // Dunkel: erst prüfen, wenn der Farbwechsel ausgeblendet ist (laufende Übergänge zeigen Zwischenfarben).
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() =>
      document.getAnimations().every((animation) => animation.playState !== 'running'),
    );
    await expectNoAxeViolations(page);
    await page.emulateMedia({ colorScheme: 'light' });

    await sheet(page).getByRole('button', { name: 'Zurück' }).click();
    await page.getByRole('button', { name: /Zur Bereichswahl/ }).click();
    await expect(page.getByRole('heading', { name: 'Wähle deinen Bereich' })).toBeVisible();

    await page.getByRole('button', { name: /^Annahme/ }).click();
    await signInAs(page, seed.counter.name, seed.counter.pin);
    const newOrder = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
    await newOrder.getByRole('button', { name: /Abholung/ }).click();
    await page
      .getByRole('group', { name: 'Kategorie' })
      .getByRole('button', { name: 'Pasta' })
      .click();
    await page
      .getByRole('tabpanel')
      .getByRole('button', { name: new RegExp(`^20 ${escapeForRegExp(DISH)}, normal `) })
      .click();
    // Die Pasta öffnet ihr Blatt mit der Wahl; ohne Wahl geht es nicht weiter.
    const choice = sheet(page).getByRole('radiogroup', { name: 'Nudelsorte' });
    await expect(choice).toBeVisible();
    await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
    await sheet(page).getByRole('button', { name: 'Fertig' }).click();
    const ticket = page.getByRole('complementary', { name: 'Bestellzettel' });
    await expect(ticket).toContainText('Nudelsorte wählen');
    await expect(ticket.getByRole('button', { name: /^Weiter/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    await ticket.getByRole('button', { name: /: Extras und Notiz$/ }).click();
    const preview = page.waitForResponse((response) => {
      const request = response.request();
      if (new URL(request.url()).pathname !== '/api/orders/preview') return false;
      return JSON.stringify(request.postDataJSON()).includes('choice_ids');
    });
    await sheet(page)
      .getByRole('radio', { name: /^Rigatoni/ })
      .click();
    const answer: unknown = await (await preview).json();
    expect(JSON.stringify(answer)).toContain(`"total_cents":${DISH_CENTS + RIGATONI_CENTS}`);
    await sheet(page).getByRole('button', { name: 'Fertig' }).click();
    await expect(ticket).toContainText(`${DISH}, normal, Rigatoni`);
    await expect(ticket).toContainText('10,00');
    await expect(ticket.getByRole('button', { name: /^Weiter/ })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});
