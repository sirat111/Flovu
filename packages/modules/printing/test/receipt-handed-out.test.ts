import type { OrderDetail } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { renderReceipt, type HandedOut, type ReceiptInput } from '../src/receipt-layout.js';
import { deliveryNow, orderWith, pizzaSalami, restaurant, tiramisu } from './receipt-fixtures.js';
import { receiptToText } from './receipt-text.js';

// Ein Bon, dessen Auftrag schon einmal an den Drucker ging, ohne dass eine Bestätigung kam: Vielleicht liegt er schon in
// der Küche. Er trägt einen der gewohnten Balken — „NACHDRUCK“, wenn nichts anders ist, „GEÄNDERT“, wenn doch — und
// darunter, wann der frühere abgeholt wurde. Ein Balken, den der Bon ohnehin hat, bleibt; die Zeile kommt dazu. Reine
// Funktion, erfundene Bestellungen, Zeiten in Europe/Berlin (Winterzeit).

const HANDED_OUT_AT = '2026-11-11T18:43:00.000Z';
const CHANGED_AT = '2026-11-11T18:50:00.000Z';

const REPRINT_BAR = `WBI${' '.repeat(15)}N A C H D R U C K`;
const CHANGED_BAR = `WBI${' '.repeat(17)}G E Ä N D E R T`;
const UNACKNOWLEDGED_BAR = `WBI${' '.repeat(9)}N I C H T   Q U I T T I E R T`;
const MAYBE_PRINTED = `...${' '.repeat(8)}Vielleicht schon um 19:43 gedruckt`;
const CHANGED_DETAIL = `...${' '.repeat(12)}Fassung 2 · geändert 19:50`;

const same: HandedOut = { at: HANDED_OUT_AT, changed: null };
const before: OrderDetail = orderWith(deliveryNow, {
  positions: [pizzaSalami],
  subtotal_cents: 2300,
  total_cents: 2550,
});
const after: OrderDetail = orderWith(deliveryNow, {
  current_revision: 2,
  positions: [pizzaSalami, tiramisu],
});
const changedSince: HandedOut = {
  at: HANDED_OUT_AT,
  changed: {
    changed_at: CHANGED_AT,
    previous: { positions: before.positions, combo_groups: [], total_cents: before.total_cents },
  },
};

type OwnFields =
  | { readonly bon_type: 'initial' }
  | Pick<Extract<ReceiptInput, { bon_type: 'reprint' }>, 'bon_type' | 'reprint'>
  | Pick<Extract<ReceiptInput, { bon_type: 'changed' }>, 'bon_type' | 'changed'>;

function text(order: OrderDetail, own: OwnFields, handedOut?: HandedOut): string[] {
  return receiptToText(
    renderReceipt({
      order,
      restaurant,
      copy: 'station',
      ...own,
      ...(handedOut === undefined ? {} : { handed_out: handedOut }),
    }),
  );
}

// Die Zeilen, die das erneute Abholen hinzufügt; alles andere bleibt der gewohnte Bon in derselben Reihenfolge.
function added(order: OrderDetail, own: OwnFields, handedOut: HandedOut): string[] {
  const usual = text(order, own);
  const extra: string[] = [];
  let next = 0;
  for (const line of text(order, own, handedOut)) {
    if (line === usual[next]) next += 1;
    else extra.push(line);
  }
  expect(next).toBe(usual.length);
  return extra;
}

describe('a receipt whose job was handed out before', () => {
  it('unchanged: adds the bar "NACHDRUCK" and the time of the earlier fetch', () => {
    expect(added(deliveryNow, { bon_type: 'initial' }, same)).toEqual([REPRINT_BAR, MAYBE_PRINTED]);
  });

  it('changed: adds the bar "GEÄNDERT" with revision and time, and marks what is new', () => {
    const lines = text(after, { bon_type: 'initial' }, changedSince);

    expect(lines.slice(4, 7)).toEqual([CHANGED_BAR, CHANGED_DETAIL, MAYBE_PRINTED]);
    expect(lines.filter((line) => line === 'HB.      NEU')).toHaveLength(1);
    expect(lines).not.toContain(REPRINT_BAR);
  });

  it('an unacknowledged order keeps its own bar first', () => {
    const lines = text(
      orderWith(deliveryNow, { acknowledged: false }),
      { bon_type: 'initial' },
      same,
    );

    expect(lines[4]).toBe(UNACKNOWLEDGED_BAR);
    expect(lines.slice(6, 8)).toEqual([REPRINT_BAR, MAYBE_PRINTED]);
  });

  it('a reprint keeps its one bar and times, the line is added below them', () => {
    const own = {
      bon_type: 'reprint',
      reprint: { reprinted_at: HANDED_OUT_AT, first_printed_at: null },
    } as const;

    expect(added(deliveryNow, own, same)).toEqual([MAYBE_PRINTED]);
  });

  it('a reprint of an order changed since the earlier fetch carries both bars', () => {
    const own = {
      bon_type: 'reprint',
      reprint: { reprinted_at: HANDED_OUT_AT, first_printed_at: null },
    } as const;
    const lines = text(after, own, changedSince);

    expect(lines[4]).toBe(REPRINT_BAR);
    expect(lines.slice(6, 9)).toEqual([CHANGED_BAR, CHANGED_DETAIL, MAYBE_PRINTED]);
    expect(lines.filter((line) => line === 'HB.      NEU')).toHaveLength(1);
  });

  it.each([
    ['nothing changed', same],
    ['the order changed again', changedSince],
  ])('a changed receipt keeps its one bar and its own marks (%s)', (_label, handedOut) => {
    const own = {
      bon_type: 'changed',
      changed: { changed_at: CHANGED_AT, previous: null },
    } as const;

    expect(added(after, own, handedOut)).toEqual([MAYBE_PRINTED]);
  });
});
