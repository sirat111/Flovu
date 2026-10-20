import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

// Schritt 3 (Shell): Seitenaufbau und Ueberschriften. Kopf mit Wortmarke, genau eine Hauptueberschrift,
// ein Hauptbereich, ein Navigationsbereich "Ansichten". Seit Sirats Vorfuehrung (2026-10-19) ist die
// Huelle sichtbar wie im Prototyp: Leerzustand mit Ueberschrift und Text, unten die Navigationsleiste
// mit der Ansicht "Bestellungen". Geprueft wird Verhalten ueber ARIA-Rollen, nicht die Umsetzung.
describe('App shell', () => {
  it('zeigt den Leerzustand des Prototyps als sichtbare Hauptueberschrift mit Text', () => {
    render(<App />);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.textContent).toBe('Alles im Fluss. Noch keine Bestellung heute.');
    // Sichtbar, nicht nur fuer Vorleser.
    expect(h1.classList.contains('visually-hidden')).toBe(false);
    const main = screen.getByRole('main');
    expect(main.querySelector('p')?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it('zeigt unten die Ansicht "Bestellungen" als aktuelle Seite', () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    const link = within(nav).getByRole('link', { name: 'Bestellungen' });
    expect(link.getAttribute('aria-current')).toBe('page');
    // Nur Symbol sichtbar (Sirat 2026-10-18), der Name steht fuer Vorleser im Link.
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('zeigt in der Navigationsleiste nur Ansichten, die es gibt', () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(within(nav).getAllByRole('link')).toHaveLength(1);
  });

  it('hat einen Kopfbereich mit der Wortmarke fluvo', () => {
    render(<App />);
    const banner = screen.getByRole('banner');
    expect(banner).toBeDefined();
    expect(banner.textContent).toContain('fluvo');
  });

  it('nennt Vorlesern im Kopf auch die Oberflaeche (Annahme), wie im Prototyp', () => {
    render(<App />);
    expect(screen.getByRole('banner').textContent).toContain('fluvo, Annahme');
  });

  it('hat genau eine Hauptueberschrift (h1)', () => {
    render(<App />);
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it('hat genau einen Hauptbereich', () => {
    render(<App />);
    expect(screen.queryAllByRole('main')).toHaveLength(1);
  });

  it('hat einen Navigationsbereich "Ansichten"', () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    expect(nav).toBeDefined();
  });

  it('setzt die Farben der Wortmarke nicht als SVG-Attribut (sondern ueber CSS)', () => {
    // var() in SVG-Praesentationsattributen ist nicht in jedem Browser verlaesslich; ueber CSS-Regeln
    // greifen die Tokens sicher, auch unter einer strengen Content-Security-Policy (AP-062).
    const { container } = render(<App />);
    const mark = container.querySelector('.brand__mark');
    expect(mark).not.toBeNull();
    const colored = Array.from(mark?.querySelectorAll('[stroke], [fill]') ?? []).filter((el) => {
      const values = [el.getAttribute('stroke'), el.getAttribute('fill')];
      return values.some((v) => v !== null && v !== 'none');
    });
    expect(colored).toHaveLength(0);
  });
});
