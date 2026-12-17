import { describe, expect, it } from 'vitest';
import {
  closingDayFromPath,
  orderIdFromPath,
  pathForOwnerOrder,
  isOwnerPath,
  ownerViewFromPath,
  pathForOwnerClosing,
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
const OWNER_VIEWS: readonly OwnerView[] = [
  'overview',
  'closing',
  'menu',
  'profile',
  'staff',
  'log',
  'customers',
  'ai',
];

describe('view-url: Seiten des Inhaberbereichs', () => {
  it('schreibt Übersicht, Tagesabschluss, Speisekarte und Profil als eigene Pfade unter „/inhaber"', () => {
    expect(pathForOwnerView('overview')).toBe('/inhaber');
    expect(pathForOwnerView('closing')).toBe('/inhaber/tagesabschluss');
    expect(pathForOwnerView('menu')).toBe('/inhaber/speisekarte');
    expect(pathForOwnerView('profile')).toBe('/inhaber/profil');
    expect(pathForOwnerView('staff')).toBe('/inhaber/mitarbeiter');
    expect(pathForOwnerView('log')).toBe('/inhaber/protokoll');
    expect(pathForOwnerView('customers')).toBe('/inhaber/kundendaten');
    expect(pathForOwnerView('ai')).toBe('/inhaber/ki');
  });

  it('findet aus dem Pfad jeder Seite dieselbe Seite wieder, auch mit Schrägstrich am Ende', () => {
    for (const view of OWNER_VIEWS) {
      expect(ownerViewFromPath(pathForOwnerView(view))).toBe(view);
      expect(ownerViewFromPath(`${pathForOwnerView(view)}/`)).toBe(view);
    }
  });

  it('fällt bei unbekannten Pfaden im Bereich auf die Übersicht zurück', () => {
    for (const path of [
      '/inhaber/profil/extra',
      '/inhaber/x',
      '/inhaber/tagesabschluss/gestern',
      '/inhaber/tagesabschluss/2026-02-30',
      '/inhaber/tagesabschluss/2026-10-05/x',
    ]) {
      expect(ownerViewFromPath(path), path).toBe('overview');
    }
  });

  // Der Tagesabschluss eines Vortags hat das Datum im Pfad; nur ein gültiges Datum, sonst die Übersicht.
  it('führt den Tagesabschluss eines Vortags über das Datum im Pfad', () => {
    expect(pathForOwnerClosing(null)).toBe('/inhaber/tagesabschluss');
    expect(pathForOwnerClosing('2026-10-05')).toBe('/inhaber/tagesabschluss/2026-10-05');
    expect(ownerViewFromPath('/inhaber/tagesabschluss/2026-10-05')).toBe('closing');
    expect(ownerViewFromPath('/inhaber/tagesabschluss/2026-10-05/')).toBe('closing');
    expect(closingDayFromPath('/inhaber/tagesabschluss/2026-10-05')).toBe('2026-10-05');
    expect(closingDayFromPath('/inhaber/tagesabschluss')).toBeNull();
    expect(closingDayFromPath('/inhaber/tagesabschluss/2026-02-30')).toBeNull();
    expect(closingDayFromPath('/inhaber/speisekarte')).toBeNull();
  });

  // Eine Bestellung aus dem Protokoll hat ihre ID im Pfad, nie Kundendaten; nur eine gültige ID, sonst die Übersicht.
  it('führt die Lese-Ansicht einer Bestellung über ihre ID im Pfad', () => {
    const id = 'bbbbbbbb-0000-4000-8000-000000000002';
    expect(pathForOwnerOrder(id)).toBe(`/inhaber/protokoll/bestellung/${id}`);
    expect(ownerViewFromPath(`/inhaber/protokoll/bestellung/${id}`)).toBe('order');
    expect(ownerViewFromPath(`/inhaber/protokoll/bestellung/${id}/`)).toBe('order');
    expect(orderIdFromPath(`/inhaber/protokoll/bestellung/${id}`)).toBe(id);
    expect(orderIdFromPath('/inhaber/protokoll')).toBeNull();
    // Ohne ID gibt es keine Bestellung: Die Seite führt dann zur Übersicht, nie auf eine leere Seite.
    expect(pathForOwnerView('order')).toBe('/inhaber');
    for (const path of [
      '/inhaber/protokoll/bestellung/0412',
      '/inhaber/protokoll/bestellung/',
      `/inhaber/protokoll/bestellung/${id}/x`,
    ]) {
      expect(ownerViewFromPath(path), path).toBe('overview');
      expect(orderIdFromPath(path), path).toBeNull();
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

  it('kennt die Angebote unter „/inhaber/angebote"', () => {
    expect(pathForOwnerView('offers')).toBe('/inhaber/angebote');
    expect(ownerViewFromPath('/inhaber/angebote/')).toBe('offers');
    expect(isOwnerPath(pathForOwnerView('offers'))).toBe(true);
  });

  it('kennt die Öffnungszeiten unter „/inhaber/oeffnungszeiten"', () => {
    expect(pathForOwnerView('hours')).toBe('/inhaber/oeffnungszeiten');
    expect(ownerViewFromPath('/inhaber/oeffnungszeiten/')).toBe('hours');
    expect(isOwnerPath(pathForOwnerView('hours'))).toBe(true);
  });
});
