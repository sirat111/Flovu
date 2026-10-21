import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComingSoon } from './ComingSoon';

// Ziel, das noch nicht gebaut ist: wird gezeigt statt weggelassen, als echter Knopf
// mit sichtbarem Zusatz „Bald“ und einem Hinweis über `aria-describedby`. Beim Drücken sagt eine
// höfliche Live-Region „Diese Funktion kommt bald.“ an; es passiert sonst nichts — kein Netzaufruf,
// keine Navigation, kein Fehler.

const ANNOUNCEMENT = 'Diese Funktion kommt bald.';

function statusTexts(): string[] {
  return screen.queryAllByRole('status').map((el) => el.textContent ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ComingSoon', () => {
  it('ist ein echter, bedienbarer Knopf mit Beschriftung und sichtbarem „Bald"', () => {
    render(<ComingSoon label="Lieferung" />);
    const button = screen.getByRole('button', { name: /Lieferung/ });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    expect(button.getAttribute('tabindex')).not.toBe('-1');
    expect(button.textContent ?? '').toContain('Lieferung');
    expect(button.textContent ?? '').toContain('Bald');
  });

  it('verweist per aria-describedby auf einen Hinweis, dass die Funktion bald kommt', () => {
    render(<ComingSoon label="Lieferung" />);
    const button = screen.getByRole('button', { name: /Lieferung/ });
    const ids = (button.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    expect(ids.length).toBeGreaterThan(0);
    const hint = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(hint).toMatch(/kommt bald/i);
  });

  it('vergibt je Knopf eine eigene Hinweis-ID', () => {
    render(
      <>
        <ComingSoon label="Lieferung" />
        <ComingSoon label="Abholung" />
      </>,
    );
    const first = screen
      .getByRole('button', { name: /Lieferung/ })
      .getAttribute('aria-describedby');
    const second = screen
      .getByRole('button', { name: /Abholung/ })
      .getAttribute('aria-describedby');
    expect(first).not.toBeNull();
    expect(first).not.toBe(second);
  });

  it('hält die Live-Region schon vor dem Drücken bereit, leer und höflich', () => {
    render(<ComingSoon label="Lieferung" />);
    const regions = screen.getAllByRole('status');
    expect(regions.length).toBeGreaterThan(0);
    expect(regions.every((el) => (el.textContent ?? '').trim() === '')).toBe(true);
    expect(regions.every((el) => el.getAttribute('aria-live') !== 'assertive')).toBe(true);
  });

  it('sagt beim Drücken „Diese Funktion kommt bald." an', () => {
    render(<ComingSoon label="Lieferung" />);

    fireEvent.click(screen.getByRole('button', { name: /Lieferung/ }));

    expect(statusTexts().some((text) => text.includes(ANNOUNCEMENT))).toBe(true);
  });

  it('ruft beim Drücken nichts im Netz ab und wirft nicht', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(<ComingSoon label="Lieferung" />);
    const button = screen.getByRole('button', { name: /Lieferung/ });

    expect(() => fireEvent.click(button)).not.toThrow();
    expect(() => fireEvent.click(button)).not.toThrow();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('bleibt beim Drücken auf derselben Adresse', () => {
    window.history.replaceState(null, '', '/?probe=1');
    render(<ComingSoon label="Lieferung" />);

    fireEvent.click(screen.getByRole('button', { name: /Lieferung/ }));

    expect(window.location.pathname + window.location.search).toBe('/?probe=1');
    window.history.replaceState(null, '', '/');
  });

  for (const key of ['Enter', ' ']) {
    it(`lässt die Taste ${key === ' ' ? 'Leertaste' : key} beim Knopf (kein eigener Tastatur-Abfang)`, () => {
      // Ein natives <button type="button"> löst bei Enter und Leertaste selbst einen Klick aus; die
      // Komponente darf das nicht verhindern. Die echte Tastatur prüft die Ende-zu-Ende-Strecke.
      render(<ComingSoon label="Lieferung" />);
      const button = screen.getByRole('button', { name: /Lieferung/ });
      button.focus();
      expect(document.activeElement).toBe(button);

      const downNotPrevented = fireEvent.keyDown(button, { key });
      const upNotPrevented = fireEvent.keyUp(button, { key });

      expect(downNotPrevented).toBe(true);
      expect(upNotPrevented).toBe(true);
      expect(document.activeElement).toBe(button);
    });
  }
});
