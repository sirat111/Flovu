import { expect, test, type Page } from '@playwright/test';
import {
  contrastDefectsOf,
  expectContrast,
  expectReallyVisible,
  visibilityDefectsOf,
} from './sichtbarkeit.js';

// Selbstprobe der Mess-Hilfen aus `sichtbarkeit.ts`: Mit kleinem, festem HTML (`page.setContent`, kein Server) wird
// belegt, dass „wirklich sichtbar“ und „lesbarer Kontrast“ bei jedem erwarteten Mangel anschlagen und ein gewöhnliches
// sichtbares Element bestehen lassen. So ist sicher, dass ein grüner Lauf der Website-Spec nicht nur daran liegt, dass
// die Hilfen nie etwas finden.

async function show(page: Page, body: string): Promise<void> {
  await page.setContent(
    `<!doctype html><html lang="de"><body style="margin:0">${body}</body></html>`,
  );
}

const target = (page: Page) => page.locator('#t');

test.describe('measurement helpers flag what is not really visible', () => {
  test('an element without area is flagged', async ({ page }) => {
    await show(page, '<span id="t" style="display:inline-block;width:0;height:0">x</span>');
    expect(await visibilityDefectsOf(target(page))).toContain('ohne Fläche');
  });

  test('an element pushed out of the viewport is flagged', async ({ page }) => {
    await show(page, '<p id="t" style="position:fixed;left:-500px;top:20px">x</p>');
    expect(await visibilityDefectsOf(target(page))).toContain('nicht ganz im Sichtfenster');
  });

  test('a clip-path that cuts the element away is flagged', async ({ page }) => {
    await show(page, '<p id="t" style="clip-path:inset(50%)">verborgen</p>');
    expect(await visibilityDefectsOf(target(page))).toContain('abgeschnitten (clip-path)');
  });

  test('an ancestor with opacity below one is flagged', async ({ page }) => {
    await show(
      page,
      '<div style="opacity:0.5"><p id="t" style="background:#fff;color:#000">blass</p></div>',
    );
    expect(await visibilityDefectsOf(target(page))).toContain('Deckkraft unter 1');
  });

  test('an element covered by another is flagged', async ({ page }) => {
    await show(
      page,
      '<div style="position:relative"><p id="t" style="margin:0;background:#fff;color:#000">verdeckt</p><div style="position:absolute;inset:0;background:#000"></div></div>',
    );
    expect(await visibilityDefectsOf(target(page))).toContain('von etwas überdeckt');
  });

  test('an ordinary visible element is not flagged', async ({ page }) => {
    await show(page, '<p id="t" style="background:#fff;color:#000">sichtbar</p>');
    await expectReallyVisible(target(page), 'gewöhnliches Element');
  });
});

test.describe('measurement helpers refuse a contrast they cannot measure', () => {
  test('text in the colour of its ground fails', async ({ page }) => {
    await show(page, '<p id="t" style="background:#fff;color:#fff">unlesbar</p>');
    const defects = await contrastDefectsOf(target(page), 'Grundfarbe');
    expect(defects.join(' ')).toContain('Kontrast');
  });

  test('a semi-transparent colour fails with a clear message', async ({ page }) => {
    await show(
      page,
      '<div style="background:#fff"><p id="t" style="color:rgba(0,0,0,0.5)">halb</p></div>',
    );
    const defects = await contrastDefectsOf(target(page), 'Halbfarbe');
    expect(defects.join(' ')).toContain('halbdurchsichtige Farbe');
  });

  test('a gradient background fails with a clear message', async ({ page }) => {
    await show(
      page,
      '<div style="background:#fff"><p id="t" style="color:#000;background:linear-gradient(90deg,#000,#fff)">verlauf</p></div>',
    );
    const defects = await contrastDefectsOf(target(page), 'Verlauf');
    expect(defects.join(' ')).toContain('Hintergrundbild oder Verlauf');
  });

  test('an ordinary readable text is not flagged', async ({ page }) => {
    await show(page, '<p id="t" style="background:#fff;color:#000">lesbar</p>');
    await expectContrast(target(page), 'lesbares Element');
  });
});
