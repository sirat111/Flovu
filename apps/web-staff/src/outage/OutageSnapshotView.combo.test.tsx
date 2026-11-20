import { createRef } from 'react';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OutageSnapshotSchema, type OutageOrder, type OutagePosition } from '@fluvo/schemas';
import { OutageSnapshotView } from './OutageSnapshotView';
import { DELIVERY, SNAPSHOT } from './fixtures.test-support';

// Kombi im Stand für den Internetausfall (ADR 0065, Nachtrag 2026-11-19; ADR 0051): Die Kombi steht nur mit ihrem
// Namen an der Stelle ihrer ersten Position, ihre Teile eingerückt darunter; inklusive Beläge tragen „(inkl.)“,
// vorgelesen „inklusive“. Beträge je Position trägt der Stand nicht, also stehen auch hier keine. Wie im Prototyp
// annahme-uebersicht, Zustand „Kombi · Notbetrieb“. Erfundene Testdaten.

const COMBO_NAME = 'Familienabend (erfunden)';

function dish(
  no: number,
  itemNumber: string,
  name: string,
  variant: string | null,
  extras: readonly string[] = [],
  included: readonly string[] = [],
  note: string | null = null,
): OutagePosition {
  return {
    position_no: no,
    quantity: 1,
    item_number: itemNumber,
    item_name: name,
    variant_name: variant,
    choices: [],
    extras: [...extras],
    included_extras: [...included],
    removals: [],
    note,
    offer_name: null,
  };
}

const WITH_COMBO: OutageOrder = {
  ...DELIVERY,
  note: null,
  positions: [
    dish(
      1,
      '23',
      'Pizza Margherita (erfunden)',
      'groß',
      ['Champignons (erfunden)', 'Zwiebeln (erfunden)'],
      ['Champignons (erfunden)'],
    ),
    dish(
      2,
      '23a',
      'Pizza Salami (erfunden)',
      'groß',
      ['Extra Käse (erfunden)'],
      [],
      'gut durchgebacken (erfunden)',
    ),
    dish(3, '53', 'Salat gemischt (erfunden)', null),
    dish(4, '15', 'Wasser 0,5 l (erfunden)', null),
    { ...dish(5, '24', 'Pizza Tonno (erfunden)', 'klein'), offer_name: 'Pizzatag (erfunden)' },
  ],
  combo_groups: [{ group_no: 1, name: COMBO_NAME, position_nos: [1, 2, 3, 4] }],
};

function shownText(element: Element): string {
  return (element.textContent ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function renderStand(order: OutageOrder): void {
  // Die Testdaten müssen die Form haben, die im Stand liegen darf.
  const snapshot = OutageSnapshotSchema.parse({ ...SNAPSHOT, orders: [order] });
  render(
    <OutageSnapshotView
      snapshot={snapshot}
      connection="offline"
      checkFailed={false}
      headingRef={createRef<HTMLHeadingElement>()}
      onRetry={() => undefined}
    />,
  );
}

function dishItems(): HTMLElement[] {
  const list = screen.getByRole('list', { name: 'Gerichte' });
  return within(list)
    .getAllByRole('listitem')
    .filter((item) => item.parentElement === list);
}

function parts(): HTMLElement[] {
  return within(screen.getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` })).getAllByRole(
    'listitem',
  );
}

describe('Stand für den Ausfall: Kombi', () => {
  it('stellt die Kombi mit ihrem Namen an die Stelle ihrer ersten Position, die Pizza ohne Kombi danach', () => {
    renderStand(WITH_COMBO);

    const items = dishItems();
    expect(items).toHaveLength(2);
    const combo = items[0] ?? document.body;
    expect(combo.querySelector('b')?.textContent).toBe(`Kombi ${COMBO_NAME}`);
    expect(within(combo).getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` })).toBeTruthy();
    expect(shownText(items[1] ?? document.body)).toBe(
      '1×24 Pizza Tonno (erfunden), kleinAngebot Pizzatag (erfunden)',
    );
  });

  it('listet die Teile mit Belägen und Notiz, „(inkl.)“ nur am inklusiven Belag', () => {
    renderStand(WITH_COMBO);

    expect(parts().map(shownText)).toEqual([
      '1×23 Pizza Margherita (erfunden), großChampignons (erfunden) (inkl.)(inklusive), Zwiebeln (erfunden)',
      '1×23a Pizza Salami (erfunden), großExtra Käse (erfunden)Notiz: gut durchgebacken (erfunden)',
      '1×53 Salat gemischt (erfunden)',
      '1×15 Wasser 0,5 l (erfunden)',
    ]);
  });

  it('zeigt „(inkl.)“ sichtbar und sagt dem Vorleser „(inklusive)“', () => {
    renderStand(WITH_COMBO);

    const margherita = parts()[0] ?? document.body;
    expect(within(margherita).getByText('(inkl.)').getAttribute('aria-hidden')).toBe('true');
    expect(within(margherita).getByText('(inklusive)').classList.contains('visually-hidden')).toBe(
      true,
    );
  });

  it('trägt an der Liste der Gerichte und der Teile ausdrücklich die Rolle „list“', () => {
    renderStand(WITH_COMBO);

    // Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste fallen.
    const dishes = screen.getByRole('list', { name: 'Gerichte' });
    const comboParts = screen.getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` });
    expect(dishes.getAttribute('role')).toBe('list');
    expect(comboParts.getAttribute('role')).toBe('list');
  });

  it('nennt bei den Gerichten keine Beträge', () => {
    renderStand(WITH_COMBO);

    expect(screen.getByRole('list', { name: 'Gerichte' }).textContent).not.toContain('€');
  });

  it('nennt ohne Kombi keine Kombi', () => {
    renderStand({ ...WITH_COMBO, combo_groups: [] });

    expect(dishItems()).toHaveLength(5);
    expect(screen.queryByText(/Kombi/)).toBeNull();
  });
});
