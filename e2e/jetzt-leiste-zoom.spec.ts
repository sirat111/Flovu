import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { nowBar } from './live-aufbau.js';

// Die Leiste „Jetzt“ klebt oben, solange sie höchstens die halbe Fensterhöhe braucht. Bei 400 % Vergrößerung (1280 ×
// 1024 geteilt durch vier: 320 × 256) wäre sie höher als das Fenster und deckte die Liste zu; dort rollt sie mit
// (WCAG 1.4.10, 2.4.11). Die Testdaten bringen eine Bestellung mit, die auf Quittieren wartet. Namen erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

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
  const [, displayName, pin] = person ?? [];
  if (code === undefined || displayName === undefined || pin === undefined) {
    throw new Error('Geräte-Code oder Annahme-Person nicht in der Ausgabe der Testdaten gefunden');
  }
  return { deviceCode: code.trim(), displayName, pin };
}

async function signIn(page: Page, data: SeedData): Promise<void> {
  await page.goto('/');
  await page.getByRole('textbox').fill(data.deviceCode);
  await page.getByRole('button', { name: /einrichten/i }).click();
  await page.getByRole('button', { name: /^Annahme/ }).click();
  await page
    .getByRole('button', { name: new RegExp(data.displayName.replace(/[()]/g, '\\$&'), 'i') })
    .click();
  for (const digit of data.pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  await expect(nowBar(page).getByRole('button', { name: /^Quittieren/ })).toBeVisible();
}

interface Stop {
  readonly name: string;
  // Anteil der Punkte des Elements, die im Bild liegen und nicht verdeckt sind.
  readonly visible: number;
}

// Was der Fokus gerade zeigt: ein Raster aus Punkten über dem Element, je Punkt die Frage, ob es dort oben liegt.
function focusedStop(page: Page): Promise<Stop | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return null;
    const box = element.getBoundingClientRect();
    const steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    let hits = 0;
    for (const x of steps) {
      for (const y of steps) {
        const top = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
        if (top !== null && (element === top || element.contains(top))) hits += 1;
      }
    }
    return {
      name: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 60),
      visible: hits / (steps.length * steps.length),
    };
  });
}

// Alle Haltepunkte der Tabulator-Taste in der Übersicht, vom Anfang der Seite an.
async function tabThrough(page: Page, key: 'Tab' | 'Shift+Tab'): Promise<Stop[]> {
  const stops: Stop[] = [];
  for (let press = 0; press < 80; press += 1) {
    await page.keyboard.press(key);
    const stop = await focusedStop(page);
    if (stop === null) break;
    stops.push(stop);
  }
  return stops;
}

// Rollt so weit, dass eine mitrollende Leiste 60 px über dem oberen Rand stünde, und liest, wo sie steht.
function barTopAfterScroll(page: Page): Promise<number> {
  return nowBar(page).evaluate((bar) => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    window.scrollTo({ top: bar.getBoundingClientRect().top + 60, behavior: 'instant' });
    return Math.round(bar.getBoundingClientRect().top);
  });
}

let seed: SeedData;

test.describe.configure({ mode: 'serial' });

test.describe('Annahme · Leiste „Jetzt“ in kleinen Fenstern', () => {
  test.beforeAll(() => {
    seed = seedAndRead();
  });

  test('bei 400 % rollt sie mit', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await signIn(page, seed);
    expect(await barTopAfterScroll(page)).toBe(-60);
  });

  for (const { zoom, ...size } of [
    { zoom: 200, width: 640, height: 400 },
    { zoom: 400, width: 320, height: 256 },
  ]) {
    test(`bei ${zoom} % ist jeder Haltepunkt der Tastatur zu sehen`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, seed);
      // Der engste Fall: Es klingelt, und unten schwebt ein Knopf mehr.
      await expect(page.getByRole('button', { name: '1 Minute stumm' })).toBeVisible();
      for (const key of ['Tab', 'Shift+Tab'] as const) {
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        const stops = await tabThrough(page, key);
        expect(stops.length, key).toBeGreaterThan(10);
        const hidden = stops.filter((stop) => stop.visible === 0).map((stop) => stop.name);
        expect(hidden, `verdeckt oder außerhalb: ${key}`).toEqual([]);
      }
    });
  }

  for (const size of [
    { width: 1280, height: 800 },
    { width: 800, height: 1280 },
    { width: 390, height: 844 },
  ]) {
    test(`bei ${size.width} × ${size.height} klebt sie weiter oben`, async ({ page }) => {
      await page.setViewportSize(size);
      await signIn(page, seed);
      // Lang genug zum Rollen, gleich wie viele Bestellungen die Testdaten haben.
      await page.locator('.overview').evaluate((overview) => {
        if (overview instanceof HTMLElement) overview.style.minHeight = '300vh';
      });
      expect(await barTopAfterScroll(page)).toBe(0);
    });
  }
});
