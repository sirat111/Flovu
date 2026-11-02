import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Bildschirmtastatur am Android-Tablet: Mit `interactive-widget=resizes-content` verkleinert Chrome den
// Layout-Viewport, solange die Tastatur offen ist, statt sie über die Seite zu legen. Erst dann kann
// „Neue Bestellung“ Suchfeld, Treffer und Zettel in der verbleibenden Höhe zeigen. Die übrigen Angaben
// des Viewports bleiben, wie sie sind (Breite, Ausgangszoom, randlose Darstellung); Zoomen bleibt
// erlaubt (WCAG 1.4.4).
const indexHtml = fileURLToPath(new URL('../index.html', import.meta.url));

// Einträge des Viewport-Metas als Schlüssel → Wert, unabhängig von Reihenfolge und Leerraum.
function viewportEntries(): ReadonlyMap<string, string> {
  const html = readFileSync(indexHtml, 'utf8');
  const metas = [...html.matchAll(/<meta\s+name="viewport"\s+content="([^"]*)"/gi)];
  expect(metas, 'genau ein <meta name="viewport">').toHaveLength(1);
  const content = metas[0]?.[1] ?? '';
  const entries = new Map<string, string>();
  for (const part of content.split(',')) {
    const [key, value] = part.split('=').map((s) => s.trim().toLowerCase());
    if (key !== undefined && key !== '') entries.set(key, value ?? '');
  }
  return entries;
}

describe('Viewport-Meta der Tablet-App', () => {
  it('lässt die Bildschirmtastatur den Inhalt verkleinern statt ihn zu überdecken', () => {
    expect(viewportEntries().get('interactive-widget')).toBe('resizes-content');
  });

  it('behält Gerätebreite, Ausgangszoom 1 und randlose Darstellung', () => {
    const entries = viewportEntries();
    expect(entries.get('width')).toBe('device-width');
    expect(entries.get('initial-scale')).toBe('1');
    expect(entries.get('viewport-fit')).toBe('cover');
  });

  it('sperrt das Zoomen nicht', () => {
    const entries = viewportEntries();
    expect(entries.get('user-scalable')).not.toBe('no');
    expect(entries.has('maximum-scale')).toBe(false);
  });
});
