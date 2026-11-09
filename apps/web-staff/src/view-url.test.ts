import { describe, expect, it } from 'vitest';
import {
  isOwnerPath,
  ownerViewFromPath,
  pathForOwnerView,
  pathForView,
  viewFromPath,
  type OwnerView,
  type ShellView,
} from './view-url';

// Welche Ansicht der angemeldeten Hülle die Adresse meint (ADR 0034: kein Router, nur der Pfad). `/` ist
// die Übersicht, `/heute` die Seite „Heute", `/neu` die Seite „Neue Bestellung"; alles andere fällt auf
// die Übersicht zurück, damit eine alte oder vertippte Adresse nie in eine leere Seite führt. Der Pfad
// trägt nie Personendaten, auch nicht Bestellart oder Entwurf.

const VIEWS: readonly ShellView[] = ['orders', 'today', 'new'];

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

  it('liest „/neu" und „/neu/" als Seite „Neue Bestellung"', () => {
    expect(viewFromPath('/neu')).toBe('new');
    expect(viewFromPath('/neu/')).toBe('new');
  });

  it('fällt bei unbekannten Pfaden auf die Übersicht zurück', () => {
    for (const path of [
      '',
      '/irgendwas',
      '/heute/extra',
      '/heutes',
      '/bestellungen',
      '/index.html',
      '/neu/abholung',
      '/neue',
    ]) {
      expect(viewFromPath(path), path).toBe('orders');
    }
  });
});

describe('view-url: Ansicht → Pfad', () => {
  it('schreibt die Übersicht als „/", „Heute" als „/heute" und „Neue Bestellung" als „/neu"', () => {
    expect(pathForView('orders')).toBe('/');
    expect(pathForView('today')).toBe('/heute');
    expect(pathForView('new')).toBe('/neu');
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

// Seiten des Inhaberbereichs: `/inhaber` ist die Übersicht, darunter je Seite ein Pfad. Ein unbekannter Pfad im
// Bereich fällt auf die Übersicht zurück, damit eine alte Adresse nie in eine leere Seite führt.
const OWNER_VIEWS: readonly OwnerView[] = ['overview', 'menu', 'profile'];

describe('view-url: Seiten des Inhaberbereichs', () => {
  it('schreibt Übersicht, Speisekarte und Profil als eigene Pfade unter „/inhaber"', () => {
    expect(pathForOwnerView('overview')).toBe('/inhaber');
    expect(pathForOwnerView('menu')).toBe('/inhaber/speisekarte');
    expect(pathForOwnerView('profile')).toBe('/inhaber/profil');
  });

  it('findet aus dem Pfad jeder Seite dieselbe Seite wieder, auch mit Schrägstrich am Ende', () => {
    for (const view of OWNER_VIEWS) {
      expect(ownerViewFromPath(pathForOwnerView(view))).toBe(view);
      expect(ownerViewFromPath(`${pathForOwnerView(view)}/`)).toBe(view);
    }
  });

  it('fällt bei unbekannten Pfaden im Bereich auf die Übersicht zurück', () => {
    for (const path of ['/inhaber/tagesabschluss', '/inhaber/profil/extra', '/inhaber/x']) {
      expect(ownerViewFromPath(path), path).toBe('overview');
    }
  });

  it('zählt jede Seite des Bereichs zum Bereich, aber keinen ähnlichen Pfad', () => {
    for (const view of OWNER_VIEWS) expect(isOwnerPath(pathForOwnerView(view))).toBe(true);
    expect(isOwnerPath('/inhaber/')).toBe(true);
    expect(isOwnerPath('/inhaber/tagesabschluss')).toBe(true);
    for (const path of ['/', '/heute', '/inhaberin', '/neu/inhaber']) {
      expect(isOwnerPath(path), path).toBe(false);
    }
  });

  it('kennt die Lieferzonen unter „/inhaber/lieferzonen"', () => {
    expect(pathForOwnerView('zones')).toBe('/inhaber/lieferzonen');
    expect(ownerViewFromPath('/inhaber/lieferzonen/')).toBe('zones');
    expect(isOwnerPath(pathForOwnerView('zones'))).toBe(true);
  });
});
