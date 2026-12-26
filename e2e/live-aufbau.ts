import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';

// Gemeinsamer Testaufbau rund um klingelnde Bestellungen (ADR 0076): einspeisen und quittieren. Die Testdaten bringen
// schon Bestellungen mit, die auf Quittieren warten; solange eine klingelt, lädt sich die App nicht neu. Erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export interface Injected {
  readonly ok: boolean;
  readonly error?: string;
  readonly order_id?: string;
  readonly ticket_id?: string;
  readonly token?: string;
}

// Speist über die echten Kern-Befehle eine KI-Bestellung, einen Rückruf-Zettel oder ein zweites Annahme-Tablet in das
// laufende Testrestaurant ein (apps/api/demo/demo-inject-once.ts), während der Server läuft, ohne etwas zurückzusetzen.
export function inject(kind: 'order' | 'callback' | 'device'): Injected {
  let out: string;
  try {
    out = execSync(
      `node --import ./apps/api/demo/enable-ts.mjs apps/api/demo/demo-inject-once.ts ${kind}`,
      { cwd: repoRoot, encoding: 'utf8' },
    );
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout ?? '';
    throw new Error(`Einspeisen fehlgeschlagen: ${stdout.trim() || String(error)}`);
  }
  const line = out.trim().split(/\r?\n/).pop() ?? '{}';
  const parsed: unknown = JSON.parse(line);
  if (typeof parsed !== 'object' || parsed === null) throw new Error('Einspeisen: keine Antwort');
  return parsed as Injected;
}

export const nowBar = (page: Page) => page.getByRole('region', { name: 'Jetzt' });
export const ackButton = (page: Page) => nowBar(page).getByRole('button', { name: /^Quittieren/ });

// Nummer der Bestellung, die die Leiste zum Quittieren anbietet; null, wenn keine. In einem Zug gelesen, weil die
// Live-Meldung die Leiste jederzeit neu zeichnet.
export async function nowBarOrderNumber(page: Page): Promise<string | null> {
  const text = (await nowBar(page).textContent()) ?? '';
  if (text.includes('Alles im Fluss.')) return null;
  // Der Knopf nennt sie: „Quittieren, Bestellung 12“.
  const number = /Quittieren(?: läuft…)?, Bestellung (\d+)/.exec(text)?.[1];
  if (number === undefined) throw new Error(`Jetzt-Leiste unlesbar: ${text}`);
  return number;
}

// Ein Tipp auf „Quittieren“, wenn jemand die Bestellung sehen konnte: Kurz nach dem Nachrücken zählt er nicht
// (`UNSEEN_MS` im Tipp-Schutz der App).
export async function tapOnceSeen(button: Locator): Promise<void> {
  await button.evaluate(async () => {
    const seenAtMs = performance.now() + 300;
    while (performance.now() < seenAtMs) await new Promise(requestAnimationFrame);
  });
  await button.click();
}

// Quittiert in der Jetzt-Leiste alles Klingelnde weg, bis dort „Alles im Fluss.“ steht und nichts mehr klingelt. Je
// Bestellung wird auf die Bestätigung gewartet (Quittieren hat keine Rücknahme). Mit der Taste: Ein Tipp gleich nach dem
// Nachrücken zählt nicht (Tipp-Schutz), und so schnell ist hier nur die Maschine.
export async function acknowledgeAll(page: Page): Promise<void> {
  for (let step = 0; step < 25; step += 1) {
    const number = await nowBarOrderNumber(page);
    if (number === null) break;
    await ackButton(page).first().press('Enter');
    await expect(page.getByText(`Bestellung ${number} quittiert.`)).toBeVisible();
    // Weiter, sobald die neu geladene Leiste diese Bestellung nicht mehr anbietet. Nummernvergleich, kein Teilstring:
    // „2 · “ steckt sonst in „12 · “.
    await expect.poll(() => nowBarOrderNumber(page), { timeout: 15_000 }).not.toBe(number);
  }
  await expect(nowBar(page)).toContainText('Alles im Fluss.');
  // Der Knopf steht nur, solange es klingelt; die Zahl zieht über die Live-Abfrage nach.
  await expect(page.getByRole('button', { name: /^(1 Minute stumm|Ton wieder an)$/ })).toHaveCount(
    0,
    {
      timeout: 15_000,
    },
  );
}
