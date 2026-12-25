import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from '../theme';
import { OwnerProfile } from './OwnerProfile';

// Profil des Inhabers (Prototyp inhaber-profil): wer angemeldet ist, das Thema dieses Geräts, Abmelden über den
// Weg des Bereichs. Erfundene Testdaten.

function renderProfile(
  leave: 'idle' | 'pending' | 'failed' = 'idle',
  name = 'Inhaber Test (erfunden)',
) {
  const onLeave = vi.fn();
  const onShowOverview = vi.fn();
  render(
    <OwnerProfile
      name={name}
      restaurantName="Test-Pizzeria (erfunden)"
      leave={leave}
      onLeave={onLeave}
      onShowOverview={onShowOverview}
    />,
  );
  return { onLeave, onShowOverview };
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
});

describe('OwnerProfile', () => {
  it('setzt den Fokus auf die Überschrift und führt zurück zur Übersicht', async () => {
    const { onShowOverview } = renderProfile();
    const heading = screen.getByRole('heading', { level: 1, name: 'Profil' });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    const back = screen.getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe('/inhaber');
    fireEvent.click(back, { button: 0 });
    expect(onShowOverview).toHaveBeenCalledTimes(1);
  });

  it('zeigt, wer angemeldet ist, und meldet über den Weg des Bereichs ab', () => {
    const { onLeave } = renderProfile();
    const panel = screen.getByRole('region', { name: 'Angemeldet' });
    expect(panel.textContent).toContain('Inhaber Test (erfunden)');
    expect(panel.textContent).toContain('Inhaber · Test-Pizzeria (erfunden)');

    fireEvent.click(within(panel).getByRole('button', { name: 'Abmelden' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('nennt „Inhaber“ nur einmal, wenn die Person so heißt', () => {
    renderProfile('idle', 'Inhaber');
    const panel = screen.getByRole('region', { name: 'Angemeldet' });
    expect(panel.textContent?.match(/Inhaber/g)).toHaveLength(1);
    expect(panel.textContent).toContain('Test-Pizzeria (erfunden)');
  });

  it('zeigt das laufende Abmelden am Knopf', () => {
    renderProfile('pending');
    const button = screen.getByRole('button', { name: 'Abmelden' });
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('sperrt den Knopf, solange das Abmelden läuft, und fängt einen weiteren Tipp ab', () => {
    const { onLeave } = renderProfile('pending');
    const button = screen.getByRole('button', { name: 'Abmelden' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);

    expect(onLeave).not.toHaveBeenCalled();
  });

  it('wählt ohne gespeicherte Wahl „Auto“ und sagt, dass es nur für dieses Gerät gilt', () => {
    renderProfile();
    const group = screen.getByRole('group', { name: 'Thema' });
    const pressed = within(group)
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent);
    expect(pressed).toEqual(['Auto']);
    expect(screen.getByText('Gilt nur für dieses Gerät.')).toBeDefined();
  });

  it('setzt das Thema sofort, merkt es sich und gibt es mit „Auto“ ans Gerät zurück', () => {
    renderProfile();
    const group = screen.getByRole('group', { name: 'Thema' });

    fireEvent.click(within(group).getByRole('button', { name: 'Dunkel' }));
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(within(group).getByRole('button', { name: 'Dunkel' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    fireEvent.click(within(group).getByRole('button', { name: 'Auto' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('auto');
  });

  it('zeigt eine gespeicherte Wahl als gewählt', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    renderProfile();
    const group = screen.getByRole('group', { name: 'Thema' });
    expect(within(group).getByRole('button', { name: 'Hell' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('sagt, wenn sich das Thema auf diesem Gerät nicht merken lässt', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderProfile();
    fireEvent.click(screen.getByRole('button', { name: 'Hell' }));
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(
      screen.getByText('Dieses Gerät merkt sich das Thema nicht. Es gilt bis zum Neuladen.'),
    ).toBeDefined();
    spy.mockRestore();
  });
});
