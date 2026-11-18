import { cleanup, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OfferSnapshot, OrderDetailPosition } from '@fluvo/schemas';
import { historySettled } from '../../test/history-settle';
import { detail, opened, renderPage, type PreviewLine } from './amend-page.test-support';

// Tagespreis am Zettel beim Ändern (ADR 0065 Punkt 4, ADR 0022): Die Vorschau nennt je Position das Angebot, mit dem
// der Server rechnet; der Zettel zeigt es als Text unter der Position, wie beim Anlegen. Passt die Rechnung nicht zum
// Zettel, steht kein Angebot da. Erfundene Testdaten.

const PIZZA_DAY: OfferSnapshot = {
  offer_id: '0c8c0c8c-0c8c-4c8c-8c8c-0000000001b0',
  name: 'Pizzatag (erfunden)',
  list_price_cents: 1300,
};

function orderWithOffer() {
  const base = detail();
  const [first] = base.positions;
  if (first === undefined) throw new Error('test setup');
  const position: OrderDetailPosition = { ...first, offer: PIZZA_DAY };
  return detail({ positions: [position] });
}

const withOffer = (line: PreviewLine) => ({ ...line, offer: PIZZA_DAY });

function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ');
}

function positions(page: HTMLElement): HTMLElement {
  return within(page).getByRole('list', { name: 'Positionen' });
}

// Das Aushängen springt im Verlauf zurück; abwarten wie in den übrigen Tests der Seite.
afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Bestellung ändern: Angebot an der Position', () => {
  it('nennt das Angebot der Vorschau unter der Position', async () => {
    renderPage({ order: orderWithOffer(), previewLine: withOffer });
    const page = await opened();

    expect(readable(positions(page).textContent)).toContain(
      'Angebot Pizzatag (erfunden) · je 11,00 € statt 13,00 €',
    );
  });

  it('nennt ohne Angebot in der Vorschau nichts davon', async () => {
    renderPage({ order: orderWithOffer() });
    const page = await opened();

    expect(positions(page).textContent).not.toContain('Angebot');
  });

  it('nennt kein Angebot, wenn die Rechnung nicht zum Zettel passt', async () => {
    renderPage({
      order: orderWithOffer(),
      previewLine: (line) => ({ ...withOffer(line), quantity: line.quantity + 1 }),
    });
    const page = await opened();

    expect(positions(page).textContent).not.toContain('Angebot');
  });
});
