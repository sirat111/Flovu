import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { ackButton, acknowledgeAll, inject, nowBar } from './live-aufbau.js';

// Ein Tablet, an dem niemand tippt, im echten Browser gegen den echten Server (ADR 0013, ADR 0045, ADR 0076): Fällt der
// Server aus, zeigt es von selbst den Weg auf Papier; ist er zurück, verschwindet der Hinweis und eine inzwischen
// eingegangene Bestellung steht da. Der Ausfall ist nachgestellt, indem jede Anfrage der Seite an die API abbricht; der
// Browser selbst bleibt „online“, es hilft also kein Ereignis des Geräts. Keine festen Wartezeiten: gewartet wird auf
// sichtbare Zustände, die Fristen sind nur Obergrenzen. Erfunden.

// Der Service Worker ist gesperrt: er soll weder `page.route` umgehen noch die Seite neu laden.
test.use({ serviceWorkers: 'block' });

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const PAPER_STEP = 'Neue Bestellungen auf Papier aufnehmen. Sie werden später nicht nachgetragen.';
// Abfrage im Takt (bis 30 s mit stehender Leitung), 20 s Frist, eine Prüfung der Verbindung.
const NOTICE_TIMEOUT_MS = 90_000;
// Die Prüfung der Verbindung läuft ohne Verbindung alle 10 s; danach lädt die Übersicht neu.
const RETURN_TIMEOUT_MS = 45_000;

interface SeedData {
  readonly deviceCode: string;
  readonly displayName: string;
  readonly pin: string;
}

function seedAndRead(): SeedData {
  const lines = execSync('pnpm seed', { cwd: repoRoot, encoding: 'utf8' }).split(/\r?\n/);
  const person = lines
    .map((line) => /^(.*\S)\s{2,}annahme\s+PIN\s+(\d{4,6})$/.exec(line.trim()))
    .find((match) => match !== null);
  const code = [...lines].reverse().find((line) => /^[A-Za-z0-9_-]{32,}$/.test(line.trim()));
  const displayName = person?.[1];
  const pin = person?.[2];
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Geräte-Code oder Annahme-Person nicht in der Ausgabe der Testdaten gefunden');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Tablet einrichten/i })).toBeVisible();
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  await expect(page.getByRole('heading', { name: /PIN für/i })).toBeVisible();
  for (const digit of data.pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
}

test('ruhendes Tablet: Papier-Hinweis ohne Tipp, nach der Rückkehr steht die neue Bestellung da', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const seed = seedAndRead();
  await signIn(page, seed);
  // Ausgangslage: nichts wartet aufs Quittieren.
  await acknowledgeAll(page);
  await expect(page.getByText(PAPER_STEP)).toHaveCount(0);

  // Der Server ist für dieses Tablet weg. Ab hier tippt niemand.
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await expect(page.getByText(PAPER_STEP).first()).toBeVisible({ timeout: NOTICE_TIMEOUT_MS });
  // Solange die Verbindung fehlt, behauptet die Leiste nicht, es warte nichts.
  await expect(nowBar(page)).toContainText('Hier kann eine neue Bestellung fehlen.');

  // Während des Ausfalls geht eine KI-Bestellung ein; das Tablet erfährt nichts davon.
  expect(inject('order').ok).toBe(true);
  await expect(ackButton(page)).toHaveCount(0);

  // Der Server ist zurück: Der Hinweis verschwindet, die neue Bestellung steht in der Leiste. Weiter ohne Tipp.
  await page.unroute('**/api/**');
  await expect(page.getByText(PAPER_STEP)).toHaveCount(0, { timeout: RETURN_TIMEOUT_MS });
  await expect(ackButton(page).first()).toBeVisible({ timeout: RETURN_TIMEOUT_MS });
  await expect(nowBar(page)).not.toContainText('Alles im Fluss.');
});
