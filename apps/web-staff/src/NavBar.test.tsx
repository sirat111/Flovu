import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavBar } from './NavBar';

// Navigationsleiste unten (prototyp/shared/nav.js): mittig in Umschalter-Form, nur Symbole; der Name
// steht für Vorleser im Element und als Tooltip. Erst die Ansichten — „Bestellungen“ (gebaut, aktuelle
// Seite) und „Heute“ (noch nicht gebaut, deshalb „kommt bald“) —, daneben die angemeldete Person mit
// „seit“. Ein Tipp auf die Person führt zum Wechseln oder Abmelden; einen eigenen Abmelden-Knopf im
// Kopf gibt es nicht.

interface RenderOpts {
  readonly onSwitchPerson?: () => void;
}

function renderNav(opts: RenderOpts = {}) {
  render(
    <NavBar
      current="orders"
      person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
      onSwitchPerson={opts.onSwitchPerson ?? (() => undefined)}
    />,
  );
  return screen.getByRole('navigation', { name: 'Ansichten' });
}

const PERSON = /Aushilfe Alex \(erfunden\)/;

describe('NavBar: Ansichten', () => {
  it('zeigt „Bestellungen" als Link mit Symbol und als aktuelle Seite', () => {
    const nav = renderNav();
    const link = within(nav).getByRole('link', { name: 'Bestellungen' });
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(link.getAttribute('title')).toBe('Bestellungen');
    expect(link.querySelector('svg')).not.toBeNull();
  });

  it('zeigt „Heute" als Knopf mit „Bald", nicht als Link und nicht als aktuelle Seite', () => {
    const nav = renderNav();
    const today = within(nav).getByRole('button', { name: /Heute/ });
    expect(today.tagName).toBe('BUTTON');
    expect(today.textContent ?? '').toContain('Bald');
    expect(today.getAttribute('aria-current')).toBeNull();
    expect(within(nav).queryByRole('link', { name: /Heute/ })).toBeNull();
  });

  it('sagt beim Drücken von „Heute" an, dass die Funktion bald kommt', () => {
    const nav = renderNav();

    fireEvent.click(within(nav).getByRole('button', { name: /Heute/ }));

    const statuses = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(statuses.some((text) => text.includes('Diese Funktion kommt bald.'))).toBe(true);
  });

  it('verlinkt nur Ansichten, die es gibt', () => {
    const nav = renderNav();
    expect(within(nav).getAllByRole('link')).toHaveLength(1);
  });

  it('ordnet Bestellungen, Heute und Person nebeneinander in dieser Reihenfolge', () => {
    const nav = renderNav();
    const items = Array.from(nav.querySelectorAll('a, button')).map((el) => el.textContent ?? '');
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Bestellungen');
    expect(items[1]).toContain('Heute');
    expect(items[2]).toMatch(PERSON);
  });
});

describe('NavBar: Person', () => {
  it('nennt Vorlesern Name, „angemeldet seit" und dass hier gewechselt oder abgemeldet wird', () => {
    const nav = renderNav();
    const person = within(nav).getByRole('button', { name: PERSON });
    const text = person.textContent ?? '';
    expect(text).toMatch(/Aushilfe Alex \(erfunden\), angemeldet seit 12:00/);
    expect(text).toMatch(/wechseln oder abmelden/i);
    expect(person.querySelector('svg')).not.toBeNull();
  });

  it('zeigt Name und „seit" als Tooltip', () => {
    const nav = renderNav();
    const person = within(nav).getByRole('button', { name: PERSON });
    expect(person.getAttribute('title')).toBe('Aushilfe Alex (erfunden) · seit 12:00');
  });

  it('führt beim Tipp genau einmal zum Wechseln/Abmelden', () => {
    const onSwitchPerson = vi.fn();
    const nav = renderNav({ onSwitchPerson });

    fireEvent.click(within(nav).getByRole('button', { name: PERSON }));

    expect(onSwitchPerson).toHaveBeenCalledTimes(1);
  });

  it('ist ein echter Knopf, der nichts absendet', () => {
    const nav = renderNav();
    const person = within(nav).getByRole('button', { name: PERSON });
    expect(person.tagName).toBe('BUTTON');
    expect(person.getAttribute('type')).toBe('button');
  });
});

describe('NavBar: auf der Seite Personenwechsel', () => {
  function renderOnPerson(opts: { onSwitchPerson?: () => void; onShowOrders?: () => void } = {}) {
    render(
      <NavBar
        current="person"
        person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
        onSwitchPerson={opts.onSwitchPerson ?? (() => undefined)}
        onShowOrders={opts.onShowOrders ?? (() => undefined)}
      />,
    );
    return screen.getByRole('navigation', { name: 'Ansichten' });
  }

  it('markiert die Person als aktuelle Seite, „Bestellungen" nicht', () => {
    const nav = renderOnPerson();
    const person = within(nav).getByRole('button', { name: PERSON });
    const orders = within(nav).getByRole('link', { name: 'Bestellungen' });
    expect(person.getAttribute('aria-current')).toBe('page');
    expect(orders.getAttribute('aria-current')).toBeNull();
  });

  it('führt über „Bestellungen" genau einmal zurück, ohne die Seite neu zu laden', () => {
    const onShowOrders = vi.fn();
    const nav = renderOnPerson({ onShowOrders });

    // fireEvent.click liefert false, wenn die Standardhandlung (Navigation) verhindert wurde.
    const notPrevented = fireEvent.click(within(nav).getByRole('link', { name: 'Bestellungen' }));

    expect(onShowOrders).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('löst beim Tipp auf die Person auf ihrer eigenen Seite nichts aus', () => {
    const onSwitchPerson = vi.fn();
    const nav = renderOnPerson({ onSwitchPerson });

    fireEvent.click(within(nav).getByRole('button', { name: PERSON }));

    expect(onSwitchPerson).not.toHaveBeenCalled();
  });

  it('markiert die Person auf der Übersicht nicht als aktuelle Seite', () => {
    const nav = renderNav();
    const person = within(nav).getByRole('button', { name: PERSON });
    expect(person.getAttribute('aria-current')).toBeNull();
  });
});
