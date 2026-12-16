import type { OrderDetail } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptCopy, type ReceiptLine } from '../src/receipt-layout.js';
import {
  deliveryNow,
  orderWith,
  pickupPreorder,
  restaurant,
  takeawayWithoutTime,
} from './receipt-fixtures.js';
import { receiptToText } from './receipt-text.js';

// Der Erstdruck einer Bestellung, die niemand quittiert hat (FA-06 2a): Im Kopf steht weiss auf schwarz „NICHT
// QUITTIERT“, darunter, dass der Bon von selbst kam und noch jemand quittieren muss — die Kueche sieht, dass die Annahme
// die Bestellung womoeglich nicht kennt. Entschieden wird am Merkmal `acknowledged` zur Zeit des Druckens, nie am Kanal.
// Alles andere bleibt der gewohnte Bon, auch die Zeit der Telefon-KI (ADR 0070). Nachdruck und geaenderter Bon behalten
// ihren eigenen Balken. Erfundene Bestellungen.

const BAR = `WBI${' '.repeat(9)}N I C H T   Q U I T T I E R T`;
const DETAIL = '...   Von selbst gedruckt · bitte noch quittieren';

type InitialCase = readonly [string, OrderDetail, ReceiptCopy];

const EVERY_COPY: readonly InitialCase[] = [
  ['delivery, station copy', deliveryNow, 'station'],
  ['delivery, driver/customer copy', deliveryNow, 'fahrer_kunde'],
  ['pickup preorder, single copy', pickupPreorder, 'single'],
  ['takeaway by hand, single copy', takeawayWithoutTime, 'single'],
];

function unacknowledged(order: OrderDetail): OrderDetail {
  return orderWith(order, { acknowledged: false });
}

function initial(order: OrderDetail, copy: ReceiptCopy): ReceiptLine[] {
  return renderReceipt({ order, restaurant, copy, bon_type: 'initial' });
}

function text(order: OrderDetail, copy: ReceiptCopy): string[] {
  return receiptToText(initial(order, copy));
}

function bars(lines: readonly ReceiptLine[]): string[] {
  return lines.flatMap((line) => (line.kind === 'text' && line.invert ? [line.text.trim()] : []));
}

describe('the first receipt of an order nobody acknowledged', () => {
  it.each(EVERY_COPY)(
    'adds exactly the bar and the line below it to the usual receipt (%s)',
    (_label, order, copy) => {
      const rendered = text(unacknowledged(order), copy);

      expect(rendered.filter((line) => line === BAR)).toHaveLength(1);
      expect(rendered.filter((line) => line === DETAIL)).toHaveLength(1);
      expect(rendered.filter((line) => line !== BAR && line !== DETAIL)).toEqual(text(order, copy));
    },
  );

  it.each(EVERY_COPY)('an acknowledged order has no such bar (%s)', (_label, order, copy) => {
    expect(bars(initial(order, copy))).not.toContain('NICHT QUITTIERT');
    expect(text(order, copy)).not.toContain(DETAIL);
  });

  it('places the bar below the order type and the copy line, above the minutes of the AI', () => {
    const order = orderWith(unacknowledged(deliveryNow), {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });

    expect(text(order, 'station').slice(2, 7)).toEqual([
      'WB.               L I E F E R U N G',
      `...${' '.repeat(12)}Exemplar Station · 1 von 2`,
      BAR,
      DETAIL,
      'WB. c a .   3 5   M i n   ( K I )',
    ]);
  });

  it('prints the bar over the full width, bold and white on black', () => {
    const line = initial(unacknowledged(takeawayWithoutTime), 'single').find(
      (candidate) => candidate.kind === 'text' && candidate.invert,
    );

    expect(line).toEqual({
      kind: 'text',
      text: '    NICHT QUITTIERT     ',
      size: 'wide_tall',
      bold: true,
      invert: true,
    });
  });

  it('stands before the bar of a preorder', () => {
    expect(bars(initial(unacknowledged(pickupPreorder), 'single'))).toEqual([
      'NICHT QUITTIERT',
      'VORBESTELLUNG',
    ]);
  });

  it('a reprint keeps only its own bar', () => {
    const lines = renderReceipt({
      order: unacknowledged(deliveryNow),
      restaurant,
      copy: 'station',
      bon_type: 'reprint',
      reprint: { reprinted_at: '2026-11-11T19:05:00.000Z', first_printed_at: null },
    });

    expect(bars(lines)).toEqual(['NACHDRUCK']);
    expect(receiptToText(lines)).not.toContain(DETAIL);
  });

  it('a changed receipt keeps only its own bar', () => {
    const lines = renderReceipt({
      order: unacknowledged(deliveryNow),
      restaurant,
      copy: 'station',
      bon_type: 'changed',
      changed: { changed_at: '2026-11-11T19:05:00.000Z', previous: null },
    });

    expect(bars(lines)).toEqual(['GEÄNDERT']);
    expect(receiptToText(lines)).not.toContain(DETAIL);
  });
});
