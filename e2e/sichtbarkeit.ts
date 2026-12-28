// Gemeinsame Mess-Hilfen für die Browser-Läufe der Website: „wirklich sichtbar“ und „lesbarer Kontrast“. Beide liefern
// eine Liste von Mängeln statt eines Urteils, damit sich ihr Anschlagen in einer Selbstprobe erwarten lässt (die
// eigentliche Prüfung erwartet eine leere Liste). Die geometrische Messung läuft im Browser (`locator.evaluate`), die
// Farbrechnung auf der Node-Seite über `kontrast-messung.ts`, damit ihr Abbruch bei halbdurchsichtigen Farben prüfbar
// bleibt.
import { expect, type Locator } from '@playwright/test';
import { contrast } from './kontrast-messung.js';

// WCAG 1.4.3 für Text.
const TEXT_CONTRAST = 4.5;

interface Paint {
  // Textfarbe des Elements.
  readonly color: string;
  // Erster nicht ganz durchsichtiger Hintergrund auf dem Weg nach oben (der wirklich gezeichnete Grund).
  readonly background: string;
  // Ein Vorfahr auf dem Weg zu diesem Grund trägt ein `background-image` (Verlauf oder Bild): dann ist die Fläche
  // ungewiss und der Kontrast nicht messbar.
  readonly backgroundHasImage: boolean;
}

interface Probe {
  // Gründe, aus denen das Element nicht wirklich sichtbar ist (leer heißt sichtbar).
  readonly visibilityDefects: readonly string[];
  readonly paint: Paint;
}

// Misst in einem Durchgang die geometrische Sichtbarkeit und die gezeichneten Farben. Der Rückruf läuft im Browser und
// steht für sich.
function probe(locator: Locator): Promise<Probe> {
  return locator.evaluate((element): Probe => {
    const fullyTransparent = (value: string): boolean =>
      value === 'transparent' || /^rgba\(.*,\s*0\)$/.test(value);
    const defects: string[] = [];
    const rect = element.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) defects.push('ohne Fläche');
    if (
      rect.left < -1 ||
      rect.top < -1 ||
      rect.right > window.innerWidth + 1 ||
      rect.bottom > window.innerHeight + 1
    ) {
      defects.push('nicht ganz im Sichtfenster');
    }

    const own = getComputedStyle(element);
    if (Number.parseFloat(own.fontSize) <= 0) defects.push('Schriftgröße null');

    let background = 'rgb(255, 255, 255)';
    let opaqueFound = false;
    let backgroundHasImage = false;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node);
      // `clip` (altes Muster) und `clip-path` am Element oder einem Vorfahren schneiden ab.
      if (style.clip !== 'auto') defects.push('abgeschnitten (clip)');
      if (style.clipPath !== 'none') defects.push('abgeschnitten (clip-path)');
      const opacity = Number.parseFloat(style.opacity);
      if (Number.isFinite(opacity) && opacity < 1) defects.push('Deckkraft unter 1');
      // Ein Vorfahr mit verborgenem Überlauf, dessen Fläche das Element nicht ganz enthält, schneidet es ab.
      if (node !== element) {
        const clipsX = style.overflowX === 'hidden' || style.overflowX === 'clip';
        const clipsY = style.overflowY === 'hidden' || style.overflowY === 'clip';
        if (clipsX || clipsY) {
          const box = node.getBoundingClientRect();
          if (
            rect.left < box.left - 1 ||
            rect.right > box.right + 1 ||
            rect.top < box.top - 1 ||
            rect.bottom > box.bottom + 1
          ) {
            defects.push('von einem Vorfahren mit verborgenem Überlauf abgeschnitten');
          }
        }
      }
      if (!opaqueFound) {
        if (style.backgroundImage !== 'none') backgroundHasImage = true;
        if (!fullyTransparent(style.backgroundColor)) {
          background = style.backgroundColor;
          opaqueFound = true;
        }
      }
    }

    // Überdeckung: Am Mittelpunkt muss das Element selbst oder ein Nachfahre liegen, nichts anderes davor.
    const centreX = rect.left + rect.width / 2;
    const centreY = rect.top + rect.height / 2;
    if (centreX < 0 || centreY < 0 || centreX > window.innerWidth || centreY > window.innerHeight) {
      defects.push('Mittelpunkt außerhalb des Sichtfensters');
    } else {
      const hit = document.elementFromPoint(centreX, centreY);
      if (hit === null || !element.contains(hit)) defects.push('von etwas überdeckt');
    }

    return {
      visibilityDefects: defects,
      paint: { color: own.color, background, backgroundHasImage },
    };
  });
}

// Mängel am Kontrast der Textfarbe gegen den gezeichneten Hintergrund: ein Hintergrundbild oder Verlauf und eine
// halbdurchsichtige Farbe machen die Messung unmöglich, zu wenig Kontrast ist zu dunkel oder zu hell.
function contrastDefects(paint: Paint, label: string): string[] {
  if (paint.backgroundHasImage) {
    return [`„${label}“: Hintergrundbild oder Verlauf, Kontrast nicht messbar`];
  }
  let ratio: number;
  try {
    ratio = contrast(paint.color, paint.background);
  } catch (error) {
    return [`„${label}“: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (ratio < TEXT_CONTRAST) {
    return [`„${label}“: Kontrast ${ratio.toFixed(2)}:1 unter 4,5:1`];
  }
  return [];
}

// Kontrast der Textfarbe gegen den wirklich gezeichneten Hintergrund, mindestens 4,5:1.
export async function expectContrast(locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ sichtbar`).toBeVisible();
  const { paint } = await probe(locator);
  expect(
    contrastDefects(paint, label),
    `„${label}“ Kontrast gegen den gezeichneten Hintergrund`,
  ).toEqual([]);
}

// Wirklich sichtbar, nicht nur im HTML: sichtbar, mit Fläche, nach dem Hinscrollen ganz im Sichtfenster, nicht
// abgeschnitten, von nichts überdeckt, mit Schriftgröße über null, voller Deckkraft und lesbarem Kontrast.
export async function expectReallyVisible(locator: Locator, label: string): Promise<void> {
  await expect(locator, `„${label}“ ist da`).toBeVisible();
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const { visibilityDefects, paint } = await probe(locator);
  expect(visibilityDefects, `„${label}“ wirklich sichtbar`).toEqual([]);
  expect(
    contrastDefects(paint, label),
    `„${label}“ Kontrast gegen den gezeichneten Hintergrund`,
  ).toEqual([]);
}

// Für die Selbstprobe: die rohen Mängel ohne vorheriges Hinscrollen, damit sich ein aus dem Bild geschobenes Element
// auch als solches zeigt.
export async function visibilityDefectsOf(locator: Locator): Promise<readonly string[]> {
  return (await probe(locator)).visibilityDefects;
}

export async function contrastDefectsOf(locator: Locator, label: string): Promise<string[]> {
  const { paint } = await probe(locator);
  return contrastDefects(paint, label);
}
