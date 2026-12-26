import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type Cookie,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { collapseExtras, expandExtras, extrasSearch, extrasToggle } from './extras-liste.js';

// „Neue Bestellung“ mit vergrößerter Anzeige und im Kontrastmodus: Alles bleibt lesbar und erreichbar,
// kein Betrag, kein Merkmal und kein Fokus verschwindet.
//
// Kontrastmodus: `forcedColors: 'active'`, je hell und dunkel. Geprüft wird mit `getComputedStyle`, was
// dort wirklich zählt: Flächen und Schatten fallen weg, Rahmen, Umriss und Systemfarben tragen die
// Unterscheidung. Grenze: Die Emulation kennt je Farbschema nur eine feste Palette; ein eigenes
// Windows-Kontrastdesign und das Malen selbst lassen sich hier nicht prüfen.
//
// Zoom: 200 % sind als Fenster 640 × 400 nachgestellt (1280 × 800 geteilt durch zwei). Hat dabei ein Feld
// den Fokus, schaltet der Modus „Tastatur offen“ mit ein, obwohl keine Tastatur offen ist (Q80). Die Tests
// verlangen diesen Modus nicht und schließen ihn nicht aus: Sie gelten für beide Antworten auf Q80.
// Dazu 320 × 568 und 360 × 740 als Absicherung des ganzen Ablaufs.
//
// Geräte-Code und PIN kommen aus der Seed-Ausgabe. Keine festen Wartezeiten. Namen und Rufnummern erfunden.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const COLOR_SCHEMES = ['light', 'dark'] as const;

interface Size {
  readonly width: number;
  readonly height: number;
}

// Installierte App am Pilotgerät, ohne und mit Tastatur (Q79).
const PILOT: Size = { width: 1280, height: 755 };
const KEYBOARD: Size = { width: 1280, height: 400 };

// 200 % auf 1280 × 800.
const ZOOM: Size = { width: 640, height: 400 };

// Fokus-Umriss aus bausteine.css: 3 px Linie mit 3 px Abstand (Q81).
const FOCUS_RING = 6;

// WCAG 1.4.3 für Text, 1.4.11 für Symbole, Ränder und Fokus-Umriss.
const TEXT_CONTRAST = 4.5;
const GRAPHIC_CONTRAST = 3;

interface SeedPerson {
  readonly displayName: string;
  readonly pin: string;
}

interface SeedData {
  readonly deviceCode: string;
  readonly person: SeedPerson;
}

// Setzt die Test-DB neu und liest den Geräte-Code und eine Annahme-Person aus der Ausgabe.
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
  if (codeLine === undefined) throw new Error('Geräte-Code nicht in der Seed-Ausgabe gefunden');
  if (person === undefined) throw new Error('keine Annahme-Person in der Seed-Ausgabe');

  return { deviceCode: codeLine.trim(), person };
}

// Weich: ein Verstoß in einem Zustand verdeckt nicht die Zustände danach.
async function softExpectNoAxeViolations(page: Page, state: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect.soft(results.violations, `axe: ${state}`).toEqual([]);
}

// Im Kontrastmodus ohne die Regel `color-contrast`: axe liest `-webkit-text-fill-color`, und Chromium
// nennt dort weiter die Farbe aus den Tokens, während es die Systemfarbe aus `color` malt. Ein dunkler
// Primärknopf gälte sonst im dunklen Schema als dunkel auf schwarz, obwohl er weiß auf schwarz steht.
// Den Kontrast misst stattdessen `softExpectTextsReadable` an `color`.
async function softExpectNoAxeViolationsForcedColors(page: Page, state: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .disableRules(['color-contrast'])
    .analyze();
  expect.soft(results.violations, `axe: ${state}`).toEqual([]);
}

// Sichtbare Texte im Bereich mit zu wenig Kontrast gegen ihre Fläche. Gesperrte Knöpfe sind nach
// WCAG 1.4.3 ausgenommen.
async function softExpectTextsReadable(scope: Locator, state: string): Promise<void> {
  const samples = await scope.evaluate((root) => {
    const transparent = /^rgba\(.*,\s*0\)$|^transparent$/;
    const found: { text: string; color: string; background: string }[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      const host = node.parentElement;
      if (text === '' || host === null) continue;
      if (host.closest('script, style, select, [aria-disabled="true"]') !== null) continue;
      if (!host.checkVisibility({ visibilityProperty: true })) continue;
      let background = '';
      let hidden = false;
      for (let up: Element | null = host; up !== null; up = up.parentElement) {
        const style = getComputedStyle(up);
        if (style.getPropertyValue('clip') !== 'auto') hidden = true;
        if (background === '' && !transparent.test(style.backgroundColor)) {
          background = style.backgroundColor;
        }
      }
      if (hidden) continue;
      found.push({ text, color: getComputedStyle(host).color, background });
    }
    return found;
  });
  const low = samples
    .filter((sample) => contrast(sample.color, sample.background) < TEXT_CONTRAST)
    .map((sample) => `${sample.text}: ${sample.color} auf ${sample.background}`);
  expect.soft(low, `Kontrast der Texte: ${state}`).toEqual([]);
}

async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin.split('')) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

// Sitzung des ersten Anmeldens dieser Datei. Die Datei prüft viele Zustände kurz hintereinander; jedes
// neue Anmelden liefe in die Anmelde-Drossel des Servers (ADR 0036), um die es hier nicht geht.
let sessionCookies: Cookie[] | undefined;

// Richtet beim ersten Mal das Gerät ein und meldet die Annahme-Person an, danach nur die Sitzung wieder;
// wartet in beiden Fällen auf die geladene Übersicht.
async function signIn(page: Page, data: SeedData): Promise<void> {
  if (sessionCookies !== undefined) {
    await page.context().addCookies(sessionCookies);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
    return;
  }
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

  await expect(page.getByRole('heading', { name: 'Lieferungen' })).toBeVisible();
  sessionCookies = await page.context().cookies();
}

type OrderTypeLabel = 'Lieferung' | 'Abholung';

// Öffnet „Neue Bestellung“ über den Kopfknopf der Bestellart. Danach steht der Fokus im Suchfeld.
async function openNewOrder(page: Page, typeLabel: OrderTypeLabel): Promise<void> {
  const group = page.getByRole('banner').getByRole('group', { name: 'Neue Bestellung' });
  // Taste statt Tipp: Die Karte liegt danach an derselben Stelle (Tipp-Schutz).
  await group.getByRole('button', { name: new RegExp(typeLabel) }).press('Enter');
  await expect(page).toHaveURL(/\/neu$/);
  await expect(searchBox(page)).toBeFocused();
}

function banner(page: Page): Locator {
  return page.getByRole('banner');
}

function ticket(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Bestellzettel' });
}

function searchBox(page: Page): Locator {
  return page.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
}

function orderTypeSwitch(page: Page): Locator {
  return page.getByRole('main').getByRole('group', { name: 'Bestellart' });
}

function steps(page: Page): Locator {
  return page.getByRole('tablist', { name: 'Schritte' });
}

function categories(page: Page): Locator {
  return page.getByRole('group', { name: 'Kategorie' });
}

// Nur in der Karte: nach dem Aufnehmen steht die Pizza auch im Zettel. Kein `\b`: „ß“ zählt in JavaScript
// nicht als Wortzeichen.
function funghiLarge(page: Page): Locator {
  return page.getByRole('tabpanel').getByRole('button', {
    name: /^23 Pizza Funghi \(erfunden\), groß /,
  });
}

function positionButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /: Extras und Notiz$/ });
}

function sumButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /Gesamtpreis ändern$/ });
}

function changedHint(page: Page): Locator {
  return ticket(page).getByText(/^Gesamtpreis von Hand/);
}

function priceSheet(page: Page): Locator {
  return page.getByRole('dialog', { name: /Gesamtpreis/ });
}

function amountField(page: Page): Locator {
  return priceSheet(page).getByRole('textbox', { name: /^Gesamtpreis in Euro/ });
}

function applyButton(page: Page): Locator {
  return priceSheet(page).getByRole('button', { name: /^Übernehmen$/ });
}

function nextButton(page: Page): Locator {
  return ticket(page).getByRole('button', { name: /^Weiter/ });
}

function discardButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Eingabe verwerfen' });
}

function createButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Bestellung anlegen' });
}

function confirmation(page: Page): Locator {
  return page.getByRole('region', { name: /^Bestellung .+ angelegt$/ });
}

function phoneField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Rufnummer/ });
}

function nameField(page: Page): Locator {
  return page.getByRole('textbox', { name: /^Name/ });
}

function streetBox(page: Page): Locator {
  return page.getByRole('combobox', { name: 'Straße', exact: true });
}

function streetOptions(page: Page): Locator {
  return page.getByRole('listbox', { name: 'Straßenvorschläge' }).getByRole('option');
}

function isPreview(res: Response): boolean {
  return res.url().endsWith('/api/orders/preview') && res.request().method() === 'POST';
}

// Vorschau mit gewähltem Ort: Eine Lieferung fragt schon ohne Ort, diese Antwort kann noch unterwegs sein.
function isPreviewWithPlace(res: Response): boolean {
  return isPreview(res) && (res.request().postData() ?? '').includes('"delivery_address"');
}

function isCreate(res: Response): boolean {
  return new URL(res.url()).pathname === '/api/orders' && res.request().method() === 'POST';
}

const ANY_AMOUNT = /\d+,\d{2}\s*€/;
const SET_AMOUNT = /12,50\s*€/;

// Holt das Element in die Mitte des Bildes und drückt erst dann probeweise: Liegt die Leiste unten oder
// etwas anderes darüber, oder steht es seitlich außerhalb, ist es nicht erreichbar.
async function expectReachable(page: Page, locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ ist da`).toBeVisible();
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await locator.click({ trial: true });
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  if (box === null || viewport === null) throw new Error(`„${label}“ ohne Maße`);
  expect(box.x, `„${label}“ links im Bild`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `„${label}“ rechts im Bild`).toBeLessThanOrEqual(viewport.width);
}

// Text, der nicht angetippt wird: ganz im Bild und von nichts verdeckt.
async function expectLegible(locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ ist da`).toBeVisible();
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await expect(locator, `„${label}“ ganz im Bild`).toBeInViewport({ ratio: 1 });
  const covered = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === null || !element.contains(hit);
  });
  expect(covered, `„${label}“ von nichts verdeckt`).toBe(false);
}

function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

async function expectNoHorizontalOverflow(page: Page, state: string): Promise<void> {
  await expect
    .poll(() => noHorizontalOverflow(page), { message: `kein waagerechtes Scrollen: ${state}` })
    .toBe(true);
}

// Sichtbare Textstücke, die abgeschnitten sind: von einem Vorfahren mit `overflow`, vom Rand des Bildes
// oder weil sie aus ihrem Knopf herausragen. Senkrecht zählt nur `hidden`/`clip`; was in sich rollt, ist
// erreichbar.
function clippedTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Nur für Vorleser (Muster `clip: rect(0 0 0 0)`, z. B. „Übersicht“ am Zurück-Knopf bis 640 px).
    const hiddenForEyes = (element: Element): boolean => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        if (getComputedStyle(node).getPropertyValue('clip') !== 'auto') return true;
      }
      return false;
    };
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      const host = node.parentElement;
      if (text === '' || host === null) continue;
      if (host.closest('script, style, select') !== null) continue;
      if (!host.checkVisibility({ visibilityProperty: true })) continue;
      if (hiddenForEyes(host)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
      const button = host.closest('button');
      const cut = rects.some((rect) => {
        if (rect.left < -1 || rect.right > window.innerWidth + 1) return true;
        if (button !== null) {
          const box = button.getBoundingClientRect();
          if (rect.left < box.left - 1 || rect.right > box.right + 1) return true;
        }
        for (
          let clip: Element | null = host;
          clip !== null && clip !== document.body;
          clip = clip.parentElement
        ) {
          const style = getComputedStyle(clip);
          const box = clip.getBoundingClientRect();
          const left = box.left + clip.clientLeft;
          const top = box.top + clip.clientTop;
          if (
            style.overflowX !== 'visible' &&
            (rect.left < left - 1 || rect.right > left + clip.clientWidth + 1)
          ) {
            return true;
          }
          if (
            (style.overflowY === 'hidden' || style.overflowY === 'clip') &&
            (rect.top < top - 1 || rect.bottom > top + clip.clientHeight + 1)
          ) {
            return true;
          }
        }
        return false;
      });
      if (cut) found.push(text);
    }
    return found;
  });
}

async function expectFits(page: Page, state: string): Promise<void> {
  await expectNoHorizontalOverflow(page, state);
  expect(await clippedTexts(page), `kein abgeschnittener Text: ${state}`).toEqual([]);
}

// Wörter, die mitten im Wort in die nächste Zeile brechen („Artike“ / „l“).
function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hiddenForEyes = (element: Element): boolean => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        if (getComputedStyle(node).getPropertyValue('clip') !== 'auto') return true;
      }
      return false;
    };
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const host = node.parentElement;
      if (host === null || host.closest('script, style, select') !== null) continue;
      if (!host.checkVisibility({ visibilityProperty: true }) || hiddenForEyes(host)) continue;
      for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => Math.round(rect.top)),
        );
        if (lines.size > 1) found.push(match[0]);
      }
    }
    return found;
  });
}

// Liegt der fokussierte Knopf oder das fokussierte Feld unter etwas anderem, oder außerhalb des Bildes?
function obscuredFocus(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return null;
    const label = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();
    const name = `${element.tagName} ${label.slice(0, 40)}`;
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return name;
    const hit = document.elementFromPoint(x, y);
    if (hit === null) return name;
    return element.contains(hit) ? null : name;
  });
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

function parseRgb(text: string): Rgb {
  const match = /^rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)/.exec(text);
  const [, r, g, b] = match ?? [];
  if (r === undefined || g === undefined || b === undefined) {
    throw new Error(`Farbe nicht lesbar: ${text}`);
  }
  return { r: Number(r), g: Number(g), b: Number(b) };
}

function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number): number => {
    const part = value / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(first: string, second: string): number {
  const a = luminance(parseRgb(first));
  const b = luminance(parseRgb(second));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

interface Stroke {
  readonly style: string;
  readonly width: number;
  readonly color: string;
}

type Side = 'top' | 'right' | 'bottom' | 'left';

interface Paint {
  readonly color: string;
  // Erste nicht durchsichtige Fläche, vom Element aus nach oben.
  readonly background: string;
  readonly outline: Stroke;
  readonly border: Readonly<Record<Side, Stroke>>;
}

function paintOf(locator: Locator): Promise<Paint> {
  return locator.evaluate((element): Paint => {
    const transparent = /^rgba\(.*,\s*0\)$|^transparent$/;
    let background = 'rgb(255, 255, 255)';
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const value = getComputedStyle(node).backgroundColor;
      if (!transparent.test(value)) {
        background = value;
        break;
      }
    }
    const style = getComputedStyle(element);
    const stroke = (kind: string, color: string, width: string): Stroke => ({
      style: kind,
      color,
      width: Number.parseFloat(width),
    });
    return {
      color: style.color,
      background,
      outline: stroke(style.outlineStyle, style.outlineColor, style.outlineWidth),
      border: {
        top: stroke(style.borderTopStyle, style.borderTopColor, style.borderTopWidth),
        right: stroke(style.borderRightStyle, style.borderRightColor, style.borderRightWidth),
        bottom: stroke(style.borderBottomStyle, style.borderBottomColor, style.borderBottomWidth),
        left: stroke(style.borderLeftStyle, style.borderLeftColor, style.borderLeftWidth),
      },
    };
  });
}

function strokeShows(stroke: Stroke, background: string, minWidth: number): boolean {
  return (
    stroke.style !== 'none' &&
    stroke.style !== 'hidden' &&
    stroke.width >= minWidth &&
    contrast(stroke.color, background) >= GRAPHIC_CONTRAST
  );
}

function outlineShows(paint: Paint, minWidth = 2): boolean {
  return strokeShows(paint.outline, paint.background, minWidth);
}

function borderShows(paint: Paint, side: Side): boolean {
  return strokeShows(paint.border[side], paint.background, 1);
}

function edgeShows(paint: Paint, side: Side): boolean {
  return borderShows(paint, side) || outlineShows(paint, 1);
}

async function expectAllSidesFramed(locator: Locator, label: string): Promise<void> {
  const paint = await paintOf(locator);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    expect(edgeShows(paint, side), `„${label}“ hat einen sichtbaren Rand (${side})`).toBe(true);
  }
}

async function expectReadableText(locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ sichtbar`).toBeVisible();
  const paint = await paintOf(locator);
  expect(
    contrast(paint.color, paint.background),
    `„${label}“ lesbar gegen die Fläche`,
  ).toBeGreaterThanOrEqual(TEXT_CONTRAST);
}

// Der Fokus-Umriss ist gezeichnet und von keinem Vorfahren oder Rand des Bildes angeschnitten.
async function expectFocusRing(locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ hat den Fokus`).toBeFocused();
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const paint = await paintOf(locator);
  expect(outlineShows(paint), `„${label}“: Fokus-Umriss sichtbar`).toBe(true);
  const cutBy = await locator.evaluate((element, ring) => {
    const rect = element.getBoundingClientRect();
    const cut: string[] = [];
    if (rect.left - ring < 0 || rect.top - ring < 0) cut.push('Bild');
    if (rect.right + ring > window.innerWidth || rect.bottom + ring > window.innerHeight) {
      cut.push('Bild');
    }
    for (let node = element.parentElement; node !== null; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) break;
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      const left = box.left + node.clientLeft;
      const top = box.top + node.clientTop;
      if (
        style.overflowX !== 'visible' &&
        (rect.left - ring < left - 1 || rect.right + ring > left + node.clientWidth + 1)
      ) {
        cut.push(node.className);
      }
      if (
        style.overflowY !== 'visible' &&
        (rect.top - ring < top - 1 || rect.bottom + ring > top + node.clientHeight + 1)
      ) {
        cut.push(node.className);
      }
    }
    return cut;
  }, FOCUS_RING);
  expect(cutBy, `„${label}“: Fokus-Umriss nicht angeschnitten`).toEqual([]);
}

// Mit echten Tastendrücken dorthin, damit `:focus-visible` greift.
async function tabTo(page: Page, locator: Locator): Promise<void> {
  for (let step = 0; step < 40; step += 1) {
    if (await locator.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(locator).toBeFocused();
}

// Abholung mit Funghi groß; die Summe vom Server steht im Zettel.
async function pickupWithFunghi(page: Page): Promise<void> {
  await openNewOrder(page, 'Abholung');
  await funghiLarge(page).click();
  await expect(sumButton(page)).toBeVisible();
  await expect(sumButton(page)).toContainText(ANY_AMOUNT);
}

// Setzt 12,50 € über das Blatt und wartet, bis das Merkmal im Zettel steht.
async function setManualTotal(page: Page): Promise<void> {
  await sumButton(page).click();
  await expect(priceSheet(page)).toBeVisible();
  await amountField(page).fill('12,50');
  await applyButton(page).click();
  await expect(priceSheet(page)).toHaveCount(0);
  await expect(changedHint(page)).toContainText(SET_AMOUNT);
  await expect(sumButton(page)).toContainText(SET_AMOUNT);
}

// Lieferung mit Funghi groß im Kunden-Schritt, die erste Zeile im Straßenkasten ist aktiv.
async function deliveryWithActiveSuggestion(page: Page): Promise<void> {
  await openNewOrder(page, 'Lieferung');
  await funghiLarge(page).click();
  await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toBeVisible();
  await nextButton(page).click();
  await streetBox(page).fill('Lin');
  await expect(streetOptions(page).nth(1)).toBeAttached();
  await streetBox(page).press('ArrowDown');
  await expect(streetOptions(page).first()).toHaveAttribute('aria-selected', 'true');
}

// Offenes Blatt der ersten Position mit gewähltem Extra, die Liste der Extras aufgeklappt.
async function openPositionSheetWithExtra(page: Page): Promise<Locator> {
  await positionButton(page).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await expandExtras(sheet);
  const box = sheet.getByRole('group', { name: 'Extras' }).getByRole('checkbox').first();
  await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'true');
  return sheet;
}

// Der Modus „Tastatur offen“: das Feld hat den Fokus, die sichtbare Höhe schrumpft.
async function openKeyboard(page: Page, field: Locator): Promise<void> {
  await field.focus();
  await expect(field).toBeFocused();
  await page.setViewportSize(KEYBOARD);
  await expect(banner(page)).toBeHidden();
}

// Trennlinie zwischen Eingabespalte und Zettel: an der Seite, mit der sie einander zugewandt sind.
async function expectAreasSeparated(page: Page, state: string): Promise<void> {
  const entry = page.locator('.new-order .entry');
  const [entryBox, ticketBox, entryPaint, ticketPaint] = await Promise.all([
    entry.boundingBox(),
    ticket(page).boundingBox(),
    paintOf(entry),
    paintOf(ticket(page)),
  ]);
  if (entryBox === null || ticketBox === null) throw new Error('Bereiche ohne Maße');
  const sideBySide = ticketBox.x >= entryBox.x + entryBox.width;
  const entrySide: Side = sideBySide ? 'right' : 'bottom';
  const ticketSide: Side = sideBySide ? 'left' : 'top';
  expect(
    edgeShows(entryPaint, entrySide) || edgeShows(ticketPaint, ticketSide),
    `Eingabe und Zettel durch eine Linie getrennt, nicht nur durch die Fläche: ${state}`,
  ).toBe(true);
}

let seed: SeedData;

test.beforeAll(() => {
  seed = seedAndRead();
});

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`Annahme · Neue Bestellung im Kontrastmodus (${colorScheme})`, () => {
    test.use({ viewport: PILOT, colorScheme, forcedColors: 'active' });

    test('Emulation greift: Medienabfrage aktiv, der Zettel trägt die Palette des Farbschemas', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
      const paint = await paintOf(ticket(page));
      expect(paint.background).toBe(
        colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)',
      );
      expect(paint.color).toBe(colorScheme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
    });

    test('Zettel mit gesetztem Gesamtpreis: Merkmal und beide Beträge lesbar', async ({ page }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page);

      await expectReadableText(changedHint(page), 'Merkmal im Zettel');
      await expect(changedHint(page)).toHaveText(
        /^Gesamtpreis von Hand 12,50\s*€ · berechnet \d+,\d{2}\s*€$/,
      );
      await expectReadableText(sumButton(page).locator('.sum__amount'), 'Betrag am Summen-Knopf');
    });

    test('Stift am Summen-Knopf: gezeichnet und gegen die Fläche zu erkennen', async ({ page }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);

      const pen = sumButton(page).locator('svg path');
      await expect(pen).toBeAttached();
      const [stroke, background, size] = await Promise.all([
        pen.evaluate((element) => getComputedStyle(element).stroke),
        paintOf(sumButton(page)).then((paint) => paint.background),
        sumButton(page)
          .locator('svg')
          .evaluate((element) => element.getBoundingClientRect().width),
      ]);
      expect(size, 'Stift hat eine Größe').toBeGreaterThan(0);
      expect(contrast(stroke, background), 'Stift gegen die Fläche').toBeGreaterThanOrEqual(
        GRAPHIC_CONTRAST,
      );
    });

    // Das SVG erbt im Kontrastmodus nur die Systemfarbe des Knopfs, wenn es keine eigene Farbe gesetzt
    // bekommt (`forced-color-adjust: preserve-parent-color`). Mit einer Farbe aus den Tokens hängt der
    // Stift nicht an der Palette, die die Person gewählt hat, und kann auf einer Fläche mittlerer
    // Helligkeit untergehen.
    test('Stift am Summen-Knopf: in der Systemfarbe des Betrags, nicht in einer Farbe der Tokens', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);

      const amount = sumButton(page).locator('.sum__amount');
      const [stroke, text] = await Promise.all([
        amount.locator('svg path').evaluate((element) => getComputedStyle(element).stroke),
        amount.evaluate((element) => getComputedStyle(element).color),
      ]);
      expect(stroke).toBe(text);
    });

    test('offline mit gesetztem Betrag: Merkmal lesbar, „Zurücknehmen“ als Knopf erkennbar, kein Betrag', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page);
      await page.context().setOffline(true);

      const mark = ticket(page).getByText('Gesamtpreis von Hand gesetzt');
      await expectReadableText(mark, 'Merkmal ohne Summe');
      await expect(ticket(page)).not.toContainText(ANY_AMOUNT);
      await expectAllSidesFramed(
        ticket(page).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }),
        'Zurücknehmen',
      );
      await page.context().setOffline(false);
    });

    test('Straßenkasten: die aktive Zeile hat einen Umriss, die anderen nicht; der Kasten hat einen Rand', async ({
      page,
    }) => {
      await signIn(page, seed);
      await deliveryWithActiveSuggestion(page);

      const active = await paintOf(streetOptions(page).first());
      const other = await paintOf(streetOptions(page).nth(1));
      expect(outlineShows(active), 'aktive Zeile mit Umriss').toBe(true);
      expect(other.outline.style, 'andere Zeile ohne Umriss').toBe('none');
      await expectAllSidesFramed(page.locator('.street__sug'), 'Straßenkasten');
    });

    test('Blatt „Gesamtpreis ändern“: Rand zur Seite, Feld und Knöpfe umrandet, Fehlertext lesbar', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await sumButton(page).click();
      await expect(priceSheet(page)).toBeVisible();

      expect(borderShows(await paintOf(priceSheet(page)), 'left'), 'Rand zur Seite').toBe(true);
      await expectAllSidesFramed(amountField(page), 'Gesamtpreis in Euro');
      await expectAllSidesFramed(applyButton(page), 'Übernehmen');
      await expectAllSidesFramed(
        priceSheet(page).getByRole('button', { name: /^Abbrechen$/ }),
        'Abbrechen',
      );

      await amountField(page).fill('abc');
      await applyButton(page).click();
      await expectReadableText(priceSheet(page).getByRole('alert'), 'Fehlertext');
    });

    test('Positionsblatt: Rand zur Seite, Felder und Knöpfe umrandet, gewähltes Extra erkennbar', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      const sheet = await openPositionSheetWithExtra(page);

      expect(borderShows(await paintOf(sheet), 'left'), 'Rand zur Seite').toBe(true);
      // Aufgeklappt ist das Feld der Extras das Suchfeld: umrandet, mit sichtbarem Fokus-Umriss.
      await expectAllSidesFramed(extrasSearch(sheet), 'Extra suchen');
      await extrasSearch(sheet).focus();
      await expectFocusRing(extrasSearch(sheet), 'Extra suchen');
      await expectAllSidesFramed(sheet.getByRole('textbox', { name: /^Notiz/ }), 'Notiz');
      await expectAllSidesFramed(sheet.getByRole('button', { name: 'Fertig' }), 'Fertig');
      // Das Kästchen trägt seinen Rand, auch ohne Farben; der Haken darin zeigt „gewählt“.
      const chosen = sheet.getByRole('checkbox', { checked: true }).first();
      await expectAllSidesFramed(chosen.locator('.check__box'), 'Kästchen des gewählten Extras');
      await expect(chosen.locator('.check__box svg')).toBeVisible();

      // Zu: der Knopf mit der Wahl im selben Rahmen.
      await collapseExtras(sheet);
      await expectAllSidesFramed(extrasToggle(sheet), 'Extras');
    });

    test('Fokus-Umriss sichtbar und nicht angeschnitten: Summen-Knopf und Felder von Zettel und Suche', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);

      await searchBox(page).focus();
      await expectFocusRing(searchBox(page), 'Suchfeld');
      await phoneField(page).focus();
      await expectFocusRing(phoneField(page), 'Rufnummer');

      await tabTo(page, sumButton(page));
      await expectFocusRing(sumButton(page), 'Summen-Knopf');
    });

    test('Fokus-Umriss sichtbar und nicht angeschnitten: Felder im Kunden-Schritt und in den Blättern', async ({
      page,
    }) => {
      await signIn(page, seed);
      await deliveryWithActiveSuggestion(page);
      await expectFocusRing(streetBox(page), 'Straße');
      await page.keyboard.press('Escape');
      await nameField(page).focus();
      await expectFocusRing(nameField(page), 'Name');
      await page.getByRole('textbox', { name: /^Hausnummer/ }).focus();
      await expectFocusRing(page.getByRole('textbox', { name: /^Hausnummer/ }), 'Hausnummer');

      await steps(page)
        .getByRole('tab', { name: /Artikel/ })
        .click();
      const sheet = await openPositionSheetWithExtra(page);
      const note = sheet.getByRole('textbox', { name: /^Notiz/ });
      await note.focus();
      await expectFocusRing(note, 'Notiz');
      await sheet.getByRole('button', { name: 'Fertig' }).click();
      await expect(sheet).toBeHidden();
    });

    test('Fokus-Umriss sichtbar: Feld im Blatt „Gesamtpreis ändern“', async ({ page }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await sumButton(page).click();
      await amountField(page).focus();
      await expectFocusRing(amountField(page), 'Gesamtpreis in Euro');
    });

    test('Eingabe und Zettel durch eine Linie getrennt, wenn die Flächen wegfallen', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await searchBox(page).blur();
      await expectAreasSeparated(page, 'feste Höhe');
    });

    test('Tastatur offen: Eingabe und Zettel durch eine Linie getrennt, Fokus-Umriss im Suchfeld ganz im Bild', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await openKeyboard(page, searchBox(page));

      await expectFocusRing(searchBox(page), 'Suchfeld');
      await expectAreasSeparated(page, 'Tastatur offen');
    });

    test('Tastatur offen: Merkmal und Betrag des gesetzten Gesamtpreises lesbar', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page);
      await openKeyboard(page, searchBox(page));

      await expectReadableText(changedHint(page), 'Merkmal im Zettel');
      await expectReadableText(sumButton(page).locator('.sum__amount'), 'Betrag am Summen-Knopf');
    });

    test('axe ohne Verstöße: Zettel, Straßenkasten, beide Blätter, Tastatur offen', async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page);
      await softExpectNoAxeViolationsForcedColors(page, 'Zettel mit gesetztem Gesamtpreis');
      await softExpectTextsReadable(page.getByRole('main'), 'Zettel mit gesetztem Gesamtpreis');

      await sumButton(page).click();
      await expect(priceSheet(page)).toBeVisible();
      await softExpectNoAxeViolationsForcedColors(page, 'Blatt „Gesamtpreis ändern“');
      await softExpectTextsReadable(priceSheet(page), 'Blatt „Gesamtpreis ändern“');
      await page.keyboard.press('Escape');
      await expect(priceSheet(page)).toHaveCount(0);

      const sheet = await openPositionSheetWithExtra(page);
      await softExpectNoAxeViolationsForcedColors(page, 'Positionsblatt, Extras aufgeklappt');
      await softExpectTextsReadable(sheet, 'Positionsblatt, Extras aufgeklappt');
      await collapseExtras(sheet);
      await softExpectNoAxeViolationsForcedColors(page, 'Positionsblatt, Extras zugeklappt');
      await softExpectTextsReadable(sheet, 'Positionsblatt, Extras zugeklappt');
      await sheet.getByRole('button', { name: 'Fertig' }).click();
      await expect(sheet).toBeHidden();

      await openKeyboard(page, searchBox(page));
      await softExpectNoAxeViolationsForcedColors(page, 'Tastatur offen');
      await softExpectTextsReadable(page.getByRole('main'), 'Tastatur offen');
    });

    test('axe ohne Verstöße: Straßenkasten mit aktiver Zeile', async ({ page }) => {
      await signIn(page, seed);
      await deliveryWithActiveSuggestion(page);
      await softExpectNoAxeViolationsForcedColors(page, 'Straßenkasten');
      await softExpectTextsReadable(page.getByRole('main'), 'Straßenkasten');
    });
  });
}

// Ein Tablet mit Touchscreen und Pixeldichte 1,5, bei 200 % also 3.
test.describe('Annahme · Neue Bestellung bei 200 % Zoom', () => {
  test.use({ viewport: ZOOM, deviceScaleFactor: 3, hasTouch: true, isMobile: true });

  for (const focusMode of ['ohne Fokus im Feld', 'mit Fokus im Feld'] as const) {
    const leaveField = async (field: Locator): Promise<void> => {
      if (focusMode === 'ohne Fokus im Feld') await field.blur();
    };

    test(`${focusMode}: Artikel, Summe, Kunden-Schritt, „Bestellung anlegen“ führt zur Bestätigung`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await leaveField(searchBox(page));
      await expectFits(page, 'Karte');

      await expectReachable(page, funghiLarge(page), 'Funghi groß');
      await funghiLarge(page).click();
      await expect(sumButton(page)).toContainText(ANY_AMOUNT);
      await leaveField(searchBox(page));
      await expectFits(page, 'Zettel mit Position');

      await expectReachable(page, sumButton(page), 'Summe');
      await expectReachable(page, nextButton(page), 'Weiter');
      await expectReachable(page, discardButton(page), 'Eingabe verwerfen');

      await phoneField(page).fill('+49 30 23125 801');
      await leaveField(phoneField(page));
      await expectReachable(page, nextButton(page), 'Weiter nach der Rufnummer');
      await nextButton(page).click();

      await nameField(page).fill('Zoomprobe Abholung (erfunden)');
      await leaveField(nameField(page));
      await expectFits(page, 'Kunden-Schritt');
      await expectReachable(page, discardButton(page), 'Eingabe verwerfen im Kunden-Schritt');
      await expectReachable(page, createButton(page), 'Bestellung anlegen');

      const created = page.waitForResponse(isCreate);
      await createButton(page).click();
      expect((await created).status()).toBe(201);
      await expect(confirmation(page)).toContainText(ANY_AMOUNT);
      await expectFits(page, 'Bestätigung');
    });

    test(`${focusMode}: gesetzter Gesamtpreis, Merkmal und Beträge lesbar, bis in die Bestätigung`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await setManualTotal(page);
      if (focusMode === 'mit Fokus im Feld') await searchBox(page).focus();

      await expectLegible(changedHint(page), 'Merkmal im Zettel');
      await expect(changedHint(page)).toContainText(/berechnet \d+,\d{2}\s*€/);
      await expectLegible(sumButton(page).locator('.sum__amount'), 'Betrag am Summen-Knopf');
      await expectLegible(sumButton(page).locator('svg'), 'Stift');
      await expectFits(page, 'Zettel mit Merkmal');

      await phoneField(page).fill('+49 30 23125 802');
      await leaveField(phoneField(page));
      await nextButton(page).click();
      await nameField(page).fill('Zoomprobe Merkmal (erfunden)');
      await leaveField(nameField(page));
      await expectLegible(changedHint(page), 'Merkmal im Kunden-Schritt');

      await createButton(page).click();
      await expect(confirmation(page)).toContainText(SET_AMOUNT);
      await expectLegible(
        confirmation(page).getByText(/^Gesamtpreis von Hand · berechnet/),
        'Merkmal in der Bestätigung',
      );
      await expectFits(page, 'Bestätigung mit Merkmal');
    });

    test(`${focusMode}: Blatt „Gesamtpreis ändern“ mit Fehlertext, „Übernehmen“ und „Abbrechen“ erreichbar`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      await sumButton(page).click();
      await expect(priceSheet(page)).toBeVisible();

      await amountField(page).fill('abc');
      await leaveField(amountField(page));
      await applyButton(page).click();

      await expectLegible(priceSheet(page).getByRole('alert'), 'Fehlertext');
      await expectFits(page, 'Blatt mit Fehlertext');
      await expectReachable(page, applyButton(page), 'Übernehmen');
      await expectReachable(
        page,
        priceSheet(page).getByRole('button', { name: /^Abbrechen$/ }),
        'Abbrechen',
      );
    });

    test(`${focusMode}: Positionsblatt mit Extra, Notiz und „Fertig“ erreichbar`, async ({
      page,
    }) => {
      await signIn(page, seed);
      await pickupWithFunghi(page);
      const sheet = await openPositionSheetWithExtra(page);
      const note = sheet.getByRole('textbox', { name: /^Notiz/ });

      await note.fill('Zoomprobe (erfunden)');
      await leaveField(note);

      await expectFits(page, 'Positionsblatt');
      await expectReachable(page, note, 'Notiz');
      await expectReachable(page, sheet.getByRole('button', { name: 'Fertig' }), 'Fertig');
    });

    for (const colorScheme of COLOR_SCHEMES) {
      test(`${focusMode}: axe ohne Verstöße auf Karte, Zettel, Blatt und im Kunden-Schritt (${colorScheme})`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme });
        await signIn(page, seed);
        await openNewOrder(page, 'Abholung');
        await leaveField(searchBox(page));
        await softExpectNoAxeViolations(page, 'Karte');

        await funghiLarge(page).click();
        await expect(sumButton(page)).toBeVisible();
        await setManualTotal(page);
        if (focusMode === 'mit Fokus im Feld') await searchBox(page).focus();
        await softExpectNoAxeViolations(page, 'Zettel mit Merkmal');

        await sumButton(page).click();
        await expect(priceSheet(page)).toBeVisible();
        if (focusMode === 'mit Fokus im Feld') await amountField(page).focus();
        await softExpectNoAxeViolations(page, 'Blatt „Gesamtpreis ändern“');
        await page.keyboard.press('Escape');
        await expect(priceSheet(page)).toHaveCount(0);

        await nextButton(page).click();
        await expect(nameField(page)).toBeAttached();
        if (focusMode === 'mit Fokus im Feld') await nameField(page).focus();
        await softExpectNoAxeViolations(page, 'Kunden-Schritt');
      });
    }
  }

  test('ohne Fokus im Feld: Bestellart, Schritte und Kategorien stehen da', async ({ page }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await searchBox(page).blur();

    await expectReachable(
      page,
      orderTypeSwitch(page).getByRole('button', { name: 'Lieferung' }),
      'Bestellart Lieferung',
    );
    await expectReachable(page, steps(page).getByRole('tab', { name: /Kunde/ }), 'Schritt Kunde');
    await expectReachable(
      page,
      categories(page).getByRole('button', { name: /Pasta/ }),
      'Kategorie Pasta',
    );
  });

  test('ohne Fokus im Feld: kein Wort bricht mitten im Wort um, auf der Karte und im Kunden-Schritt', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Abholung');
    await searchBox(page).blur();
    await expect(steps(page)).toBeVisible();
    expect.soft(await brokenWords(page), 'Karte').toEqual([]);

    await funghiLarge(page).click();
    await expect(sumButton(page)).toBeVisible();
    await nextButton(page).click();
    await nameField(page).focus();
    await nameField(page).blur();
    await expect(steps(page)).toBeVisible();
    expect.soft(await brokenWords(page), 'Kunden-Schritt').toEqual([]);
  });

  test('Lieferung mit Fokus in der Straße: Vorschläge erreichbar, die erste Zeile lässt sich wählen', async ({
    page,
  }) => {
    await signIn(page, seed);
    await openNewOrder(page, 'Lieferung');
    await funghiLarge(page).click();
    await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toBeVisible();
    await nextButton(page).click();
    await streetBox(page).fill('Lin');
    const first = streetOptions(page).first();
    await expect(first).toBeVisible();

    await expectNoHorizontalOverflow(page, 'Straßenvorschläge');
    await expectReachable(page, first, 'erster Straßenvorschlag');
    const chosen = (await first.innerText()).split('\n')[0] ?? '';
    await first.click();

    await expect(streetBox(page)).toHaveValue(chosen);
    await expect(streetOptions(page)).toHaveCount(0);
  });

  test('offline mit gesetztem Betrag: Merkmal und „Zurücknehmen“ erreichbar, kein Betrag', async ({
    page,
  }) => {
    await signIn(page, seed);
    await pickupWithFunghi(page);
    await setManualTotal(page);
    await page.context().setOffline(true);

    await expectLegible(ticket(page).getByText('Gesamtpreis von Hand gesetzt'), 'Merkmal');
    await expect(ticket(page)).not.toContainText(ANY_AMOUNT);
    await expectReachable(
      page,
      ticket(page).getByRole('button', { name: /^Zurücknehmen: Gesamtpreis von Hand$/ }),
      'Zurücknehmen',
    );
    await expectFits(page, 'offline mit Merkmal');
    await page.context().setOffline(false);
  });

  test('Tab durch die Seite: kein Fokus liegt verdeckt oder außerhalb des Bildes, bis „Eingabe verwerfen“', async ({
    page,
  }) => {
    await signIn(page, seed);
    await pickupWithFunghi(page);
    await searchBox(page).blur();

    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press('Tab');
      await expect.poll(() => obscuredFocus(page), { message: `Tab-Halt ${step}` }).toBeNull();
      if (await discardButton(page).evaluate((element) => element === document.activeElement)) {
        return;
      }
    }
    throw new Error('„Eingabe verwerfen“ per Tab nicht erreicht');
  });
});

// Absicherung kleiner Geräte: kein eigener Layout-Bau, der Ablauf muss nur durchgehen.
for (const { width, height, phones } of [
  { width: 320, height: 568, phones: ['+49 30 23125 811', '+49 30 23125 812'] },
  { width: 360, height: 740, phones: ['+49 30 23125 813', '+49 30 23125 814'] },
] as const) {
  test.describe(`Annahme · Neue Bestellung auf ${width} × ${height}`, () => {
    test.use({
      viewport: { width, height },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });

    test('Abholung: von Artikel bis „Bestellung anlegen“ erreichbar, kein waagerechter Überlauf', async ({
      page,
    }) => {
      await signIn(page, seed);
      await openNewOrder(page, 'Abholung');
      await expectNoHorizontalOverflow(page, 'Karte');

      await expectReachable(page, funghiLarge(page), 'Funghi groß');
      await funghiLarge(page).click();
      await expect(sumButton(page)).toContainText(ANY_AMOUNT);
      await expectNoHorizontalOverflow(page, 'Zettel mit Position');
      await expectReachable(page, discardButton(page), 'Eingabe verwerfen');

      await phoneField(page).fill(phones[0]);
      await expectReachable(page, nextButton(page), 'Weiter');
      await nextButton(page).click();

      await nameField(page).fill(`Schmalprobe Abholung ${width} (erfunden)`);
      await expectNoHorizontalOverflow(page, 'Kunden-Schritt');
      await expectReachable(page, createButton(page), 'Bestellung anlegen');

      const created = page.waitForResponse(isCreate);
      await createButton(page).click();
      expect((await created).status()).toBe(201);
      await expect(confirmation(page)).toContainText(ANY_AMOUNT);
      await expectNoHorizontalOverflow(page, 'Bestätigung');
    });

    test('Lieferung: von Artikel bis „Bestellung anlegen“ erreichbar, kein waagerechter Überlauf', async ({
      page,
    }) => {
      await signIn(page, seed);
      await openNewOrder(page, 'Lieferung');

      await funghiLarge(page).click();
      await expect(ticket(page).getByRole('list', { name: 'Positionen' })).toBeVisible();
      await funghiLarge(page).click();
      await phoneField(page).fill(phones[1]);
      await expectReachable(page, nextButton(page), 'Weiter');
      await nextButton(page).click();

      await nameField(page).fill(`Schmalprobe Lieferung ${width} (erfunden)`);
      await streetBox(page).fill('Lin');
      await expect(streetOptions(page).first()).toBeVisible();
      await expectNoHorizontalOverflow(page, 'Straßenvorschläge');
      await streetBox(page).fill('Linienweg (erfunden)');
      await page.getByRole('textbox', { name: /^Hausnummer/ }).fill('7a');
      // Lieferung mit Straße: „Adresse merken?“ mit Nein beantworten, sonst fragt das Blatt vor dem Anlegen (ADR 0066, FA-05 T3).
      await page
        .getByRole('group', { name: 'Adresse merken?' })
        .getByRole('button', { name: 'Nein' })
        .click();
      const preview = page.waitForResponse(isPreviewWithPlace);
      await page
        .getByRole('combobox', { name: 'Zone' })
        .selectOption({ label: 'Altdorf (erfunden) · 99911' });
      expect((await preview).status()).toBe(200);

      await expect(sumButton(page)).toContainText(ANY_AMOUNT);
      await expectNoHorizontalOverflow(page, 'Lieferung mit Ort');
      await expectReachable(page, createButton(page), 'Bestellung anlegen');

      const created = page.waitForResponse(isCreate);
      await createButton(page).click();
      expect((await created).status()).toBe(201);
      await expect(confirmation(page)).toContainText(ANY_AMOUNT);
      await expectNoHorizontalOverflow(page, 'Bestätigung');
    });
  });
}
