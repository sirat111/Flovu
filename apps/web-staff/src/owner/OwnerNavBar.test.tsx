import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OwnerNavBar } from './OwnerNavBar';

// Leiste unten im Inhaberbereich (Prototyp shared/inhaber.js): die vier meistgenutzten Ansichten plus Person, nur
// Symbole, der Name steht für Vorleser im Element. Jedes Symbol führt mit einer echten Adresse zu seiner Seite.
// Erfundene Testdaten.

function renderNav(current: 'overview' | 'closing' | 'menu' | 'ai' | 'profile' = 'overview') {
  const onNavigate = vi.fn();
  render(
    <OwnerNavBar current={current} personName="Inhaber Test (erfunden)" onNavigate={onNavigate} />,
  );
  const nav = screen.getByRole('navigation', { name: 'Ansichten' });
  return { nav, onNavigate };
}

describe('OwnerNavBar', () => {
  it('zeigt die vier Ansichten und die Person in der Reihenfolge des Prototyps', () => {
    const { nav } = renderNav();
    const names = [...nav.querySelectorAll('a, button')].map((el) => el.textContent);
    expect(names).toEqual([
      'Übersicht',
      'Tagesabschluss',
      'Speisekarte',
      'KI und Annahmestopp',
      'Profil von Inhaber Test (erfunden): Thema wählen oder abmelden',
    ]);
  });

  it('führt mit echten Adressen zu Übersicht, Tagesabschluss, Speisekarte und Profil', () => {
    const { nav } = renderNav();
    expect(within(nav).getByRole('link', { name: 'Übersicht' }).getAttribute('href')).toBe(
      '/inhaber',
    );
    expect(within(nav).getByRole('link', { name: 'Tagesabschluss' }).getAttribute('href')).toBe(
      '/inhaber/tagesabschluss',
    );
    expect(within(nav).getByRole('link', { name: 'Speisekarte' }).getAttribute('href')).toBe(
      '/inhaber/speisekarte',
    );
    expect(
      within(nav)
        .getByRole('link', { name: /^Profil von/ })
        .getAttribute('href'),
    ).toBe('/inhaber/profil');
  });

  it('markiert die aktuelle Seite', () => {
    const { nav } = renderNav('menu');
    expect(
      within(nav).getByRole('link', { name: 'Speisekarte' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Übersicht' }).hasAttribute('aria-current')).toBe(
      false,
    );
  });

  it('wechselt beim gewöhnlichen Klick ohne Neuladen', () => {
    const { nav, onNavigate } = renderNav();
    const link = within(nav).getByRole('link', { name: 'Speisekarte' });
    const notPrevented = fireEvent.click(link, { button: 0 });
    expect(notPrevented).toBe(false);
    expect(onNavigate).toHaveBeenCalledWith('menu');
    fireEvent.click(within(nav).getByRole('link', { name: /^Profil von/ }), { button: 0 });
    expect(onNavigate).toHaveBeenLastCalledWith('profile');
    fireEvent.click(within(nav).getByRole('link', { name: 'Tagesabschluss' }), { button: 0 });
    expect(onNavigate).toHaveBeenLastCalledWith('closing');
  });

  it('führt zu „KI und Annahmestopp“; gesperrt ist in der Leiste nichts mehr', () => {
    const { nav, onNavigate } = renderNav();
    const ai = within(nav).getByRole('link', { name: 'KI und Annahmestopp' });
    expect(ai.getAttribute('href')).toBe('/inhaber/ki');
    expect(within(nav).queryAllByRole('button')).toHaveLength(0);

    const notPrevented = fireEvent.click(ai, { button: 0 });
    expect(notPrevented).toBe(false);
    expect(onNavigate).toHaveBeenCalledWith('ai');
  });

  it('markiert „KI und Annahmestopp“ als aktuelle Seite', () => {
    const { nav } = renderNav('ai');
    expect(
      within(nav).getByRole('link', { name: 'KI und Annahmestopp' }).getAttribute('aria-current'),
    ).toBe('page');
  });
});
