import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OwnerNavBar } from './OwnerNavBar';

// Leiste unten im Inhaberbereich (Prototyp shared/inhaber.js): die vier meistgenutzten Ansichten plus Person, nur
// Symbole, der Name steht für Vorleser im Element. Was es noch nicht gibt, ist sichtbar gesperrt und sagt beim
// Antippen, warum (nie stumm, nie ein kaputter Link). Erfundene Testdaten.

function renderNav(current: 'overview' | 'menu' | 'profile' = 'overview') {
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
      'Tagesabschluss. Noch nicht da',
      'Speisekarte',
      'KI und Annahmestopp. Noch nicht da',
      'Profil von Inhaber Test (erfunden): Thema wählen oder abmelden',
    ]);
  });

  it('führt mit echten Adressen zu Übersicht, Speisekarte und Profil', () => {
    const { nav } = renderNav();
    expect(within(nav).getByRole('link', { name: 'Übersicht' }).getAttribute('href')).toBe(
      '/inhaber',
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
  });

  it('sperrt, was es noch nicht gibt, sichtbar und nennt den Grund', () => {
    const { nav, onBlocked, onNavigate } = renderNav();
    const closing = within(nav).getByRole('button', { name: /^Tagesabschluss/ });
    const ai = within(nav).getByRole('button', { name: /^KI und Annahmestopp/ });
    expect(closing.getAttribute('aria-disabled')).toBe('true');
    expect(ai.getAttribute('aria-disabled')).toBe('true');
    expect(closing.hasAttribute('disabled')).toBe(false);

    fireEvent.click(closing);
    expect(onBlocked).toHaveBeenCalledWith('Tagesabschluss ist noch nicht da.');
    fireEvent.click(ai);
    expect(onBlocked).toHaveBeenLastCalledWith('KI und Annahmestopp ist noch nicht da.');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
