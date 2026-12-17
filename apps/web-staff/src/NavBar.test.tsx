import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavBar } from './NavBar';

// Navigationsleiste unten (prototyp/shared/nav.js): mittig in Umschalter-Form, nur Symbole; der Name
// steht für Vorleser im Element und als Tooltip. Erst die Ansichten — „Bestellungen“ (aktuelle Seite)
// und „Heute“ —, daneben die angemeldete Person mit „seit“. Ein Tipp auf die Person führt zum Wechseln
// oder Abmelden; einen eigenen Abmelden-Knopf im Kopf gibt es nicht.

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

  it('verlinkt nur Ansichten, die es gibt', () => {
    const nav = renderNav();
    expect(within(nav).getAllByRole('link')).toHaveLength(2);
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

// „Heute" ist ein echter Link auf `/heute` wie „Bestellungen" auf `/`, ohne „Bald". Die aktuelle
// Ansicht trägt `aria-current="page"`. Mit Rückruf wechselt der Link die Ansicht ohne Neuladen (die
// Hülle schreibt die Adresse selbst, ADR 0034); mit Zusatztaste bleibt er ein gewöhnlicher Link.
describe('NavBar: Ansicht „Heute"', () => {
  function renderOn(
    current: 'orders' | 'today' | 'person',
    opts: { onShowOrders?: () => void; onShowToday?: () => void } = {},
  ) {
    render(
      <NavBar
        current={current}
        person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
        onSwitchPerson={() => undefined}
        {...(opts.onShowOrders !== undefined ? { onShowOrders: opts.onShowOrders } : {})}
        {...(opts.onShowToday !== undefined ? { onShowToday: opts.onShowToday } : {})}
      />,
    );
    return screen.getByRole('navigation', { name: 'Ansichten' });
  }

  it('zeigt „Heute" als Link auf /heute mit Symbol und Tooltip, ohne „Bald"', () => {
    const nav = renderOn('orders');
    const today = within(nav).getByRole('link', { name: 'Heute' });
    expect(today.getAttribute('href')).toBe('/heute');
    expect(today.getAttribute('title')).toBe('Heute');
    expect(today.querySelector('svg')).not.toBeNull();
    expect(today.textContent ?? '').not.toContain('Bald');
    expect(within(nav).queryByRole('button', { name: /Heute/ })).toBeNull();
  });

  it('löst beim Tipp auf „Heute" keine Ansage aus', () => {
    const nav = renderOn('orders', { onShowToday: () => undefined });

    fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }));

    const statuses = screen.queryAllByRole('status').map((el) => el.textContent ?? '');
    expect(statuses.some((text) => text.includes('kommt bald'))).toBe(false);
  });

  it('markiert auf der Übersicht „Bestellungen" als aktuelle Seite, „Heute" nicht', () => {
    const nav = renderOn('orders');
    expect(
      within(nav).getByRole('link', { name: 'Bestellungen' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Heute' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('markiert auf „Heute" nur „Heute" als aktuelle Seite', () => {
    const nav = renderOn('today');
    expect(within(nav).getByRole('link', { name: 'Heute' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      within(nav).getByRole('link', { name: 'Bestellungen' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(
      within(nav).getByRole('button', { name: PERSON }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('führt über „Heute" genau einmal zur Seite „Heute", ohne die Seite neu zu laden', () => {
    const onShowToday = vi.fn();
    const nav = renderOn('orders', { onShowToday });

    // fireEvent.click liefert false, wenn die Standardhandlung (Navigation) verhindert wurde.
    const notPrevented = fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }));

    expect(onShowToday).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('führt auch vom Personenwechsel aus über „Heute" zur Seite „Heute"', () => {
    const onShowToday = vi.fn();
    const nav = renderOn('person', { onShowOrders: () => undefined, onShowToday });

    const notPrevented = fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }));

    expect(onShowToday).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('verlinkt genau die beiden Ansichten, in dieser Reihenfolge, vor der Person', () => {
    const nav = renderOn('orders');
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/', '/heute']);
    const items = Array.from(nav.querySelectorAll('a, button'));
    expect(items).toHaveLength(3);
    expect(items[2]?.textContent ?? '').toMatch(PERSON);
  });
});

describe('NavBar: Links mit Zusatztaste', () => {
  for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const) {
    it(`lässt „Heute" und „Bestellungen" mit ${modifier} als gewöhnlichen Link stehen`, () => {
      const onShowOrders = vi.fn();
      const onShowToday = vi.fn();
      render(
        <NavBar
          current="person"
          person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
          onSwitchPerson={() => undefined}
          onShowOrders={onShowOrders}
          onShowToday={onShowToday}
        />,
      );
      const nav = screen.getByRole('navigation', { name: 'Ansichten' });

      const todayNotPrevented = fireEvent.click(within(nav).getByRole('link', { name: 'Heute' }), {
        [modifier]: true,
      });
      const ordersNotPrevented = fireEvent.click(
        within(nav).getByRole('link', { name: 'Bestellungen' }),
        { [modifier]: true },
      );

      expect(todayNotPrevented).toBe(true);
      expect(ordersNotPrevented).toBe(true);
      expect(onShowToday).not.toHaveBeenCalled();
      expect(onShowOrders).not.toHaveBeenCalled();
    });
  }

  it('lässt einen Klick mit der mittleren Maustaste als gewöhnlichen Link stehen', () => {
    const onShowToday = vi.fn();
    render(
      <NavBar
        current="orders"
        person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
        onSwitchPerson={() => undefined}
        onShowToday={onShowToday}
      />,
    );
    const link = within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
      name: 'Heute',
    });

    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(onShowToday).not.toHaveBeenCalled();
  });
});

describe('NavBar: offene Rückrufe', () => {
  const links = () => within(screen.getByRole('navigation', { name: 'Ansichten' }));
  const renderCount = (openCallbacks: number) => {
    render(
      <NavBar
        current="today"
        person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
        onSwitchPerson={() => undefined}
        openCallbacks={openCallbacks}
      />,
    );
    return links().getByRole('link', { name: /^Bestellungen/ });
  };

  it.each([
    [1, '1', 'Bestellungen, 1 offener Rückruf'],
    [99, '99', 'Bestellungen, 99 offene Rückrufe'],
    [100, '99+', 'Bestellungen, 100 offene Rückrufe'],
  ])('zeigt %i als „%s“ und nennt es im Namen des Links', (count, shown, name) => {
    const link = renderCount(count);
    expect(link.querySelector('.nav__count')?.textContent).toBe(shown);
    expect(links().getByRole('link', { name })).toBe(link);
  });

  it('zeigt ohne offenen Rückruf keinen Zähler', () => {
    const link = renderCount(0);
    expect(link.querySelector('.nav__count')).toBeNull();
    expect(link.textContent).toBe('Bestellungen');
  });
});
