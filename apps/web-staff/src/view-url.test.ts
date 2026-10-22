import { describe, expect, it } from 'vitest';
import { pathForView, viewFromPath, type ShellView } from './view-url';

// Welche Ansicht der angemeldeten Hülle die Adresse meint (ADR 0034: kein Router, nur der Pfad). `/` ist
// die Übersicht, `/heute` die Seite „Heute"; alles andere fällt auf die Übersicht zurück, damit eine
// alte oder vertippte Adresse nie in eine leere Seite führt. Der Pfad trägt nie Personendaten.

const VIEWS: readonly ShellView[] = ['orders', 'today'];

describe('view-url: Pfad → Ansicht', () => {
  it('liest „/" als Übersicht', () => {
    expect(viewFromPath('/')).toBe('orders');
  });

  it('liest „/heute" als Seite „Heute"', () => {
    expect(viewFromPath('/heute')).toBe('today');
  });

  it('liest „/heute/" mit Schrägstrich am Ende ebenfalls als Seite „Heute"', () => {
    expect(viewFromPath('/heute/')).toBe('today');
  });

  it('fällt bei unbekannten Pfaden auf die Übersicht zurück', () => {
    for (const path of [
      '',
      '/irgendwas',
      '/heute/extra',
      '/heutes',
      '/bestellungen',
      '/index.html',
    ]) {
      expect(viewFromPath(path), path).toBe('orders');
    }
  });
});

describe('view-url: Ansicht → Pfad', () => {
  it('schreibt die Übersicht als „/" und „Heute" als „/heute"', () => {
    expect(pathForView('orders')).toBe('/');
    expect(pathForView('today')).toBe('/heute');
  });

  it('findet aus dem Pfad jeder Ansicht dieselbe Ansicht wieder', () => {
    for (const view of VIEWS) {
      expect(viewFromPath(pathForView(view))).toBe(view);
    }
  });

  it('gibt jeder Ansicht einen eigenen Pfad ohne Abfrage oder Anker', () => {
    const paths = VIEWS.map(pathForView);
    expect(new Set(paths).size).toBe(VIEWS.length);
    for (const path of paths) {
      expect(path.startsWith('/')).toBe(true);
      expect(path).not.toMatch(/[?#]/);
    }
  });
});
