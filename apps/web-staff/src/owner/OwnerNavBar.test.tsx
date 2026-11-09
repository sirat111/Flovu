import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OwnerNavBar } from './OwnerNavBar';

// Leiste unten im Inhaberbereich (Prototyp shared/inhaber.js): die vier meistgenutzten Ansichten plus Person, nur
// Symbole, der Name steht für Vorleser im Element. Was es noch nicht gibt, ist sichtbar gesperrt und sagt beim
// Antippen, warum (nie stumm, nie ein kaputter Link). Erfundene Testdaten.

function renderNav(current: 'overview' | 'closing' | 'menu' | 'profile' = 'overview') {
  const onNavigate = vi.fn();
  const onBlocked = vi.fn();
  render(
    <OwnerNavBar
      current={current}
      personName="Inhaber Test (erfunden)"
      onNavigate={onNavigate}
      onBlocked={onBlocked}
    />,
  );
  const nav = screen.getByRole('navigation', { name: 'Ansichten' });
  return { nav, onNavigate, onBlocked };
}

describe('OwnerNavBar', () => {
  it('zeigt die vier Ansichten und die Person in der Reihenfolge des Prototyps', () => {
    const { nav } = renderNav();
    const names = [...nav.querySelectorAll('a, button')].map((el) => el.textContent);
    expect(names).toEqual([
      'Übersicht',
      'Tagesabschluss',
      'Speisekarte',
      'KI und Annahmestopp. Noch nicht da',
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

  it('sperrt, was es noch nicht gibt, sichtbar und nennt den Grund', () => {
    const { nav, onBlocked, onNavigate } = renderNav();
    const ai = within(nav).getByRole('button', { name: /^KI und Annahmestopp/ });
    expect(within(nav).getAllByRole('button')).toHaveLength(1);
    expect(ai.getAttribute('aria-disabled')).toBe('true');
    expect(ai.hasAttribute('disabled')).toBe(false);

    fireEvent.click(ai);
    expect(onBlocked).toHaveBeenCalledWith('KI und Annahmestopp ist noch nicht da.');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
