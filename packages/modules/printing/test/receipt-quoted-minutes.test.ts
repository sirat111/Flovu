import { OrderDetailSchema, type OrderDetail } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { renderReceipt, type ReceiptCopy } from '../src/receipt-layout.js';
import { deliveryNow, restaurant, takeawayWithoutTime } from './receipt-fixtures.js';
import { receiptToText } from './receipt-text.js';

// Die vorgelesene Zeit auf dem Bon (ADR 0070): Hat die Telefon-KI dem Gast eine Zeit vorgelesen (`quoted_minutes`)
// und hat noch niemand eine Zeit bestaetigt (`due_at` leer), steht an der Stelle der Zeit „ca. N Min (KI)“ in grosser
// Schrift — die Kueche sieht, was dem Gast gesagt wurde, und dass es keine bestaetigte Zeit ist. Ist eine Zeit
// bestaetigt, gilt sie, und die vorgelesene erscheint nicht. Ohne vorgelesene Zeit bleibt es bei „Ohne Zeitangabe“.
// Erfundene Bestellungen.

const QUOTED_LINE = 'WB. c a .   3 5   M i n   ( K I )';
const WITHOUT_TIME_LINE = 'WB. O h n e   Z e i t a n g a b e';

// Durch das Lese-Schema, damit nur Formen vorkommen, die `readOrderDetail` liefern kann.
function withQuoted(base: OrderDetail, changes: Record<string, unknown>): OrderDetail {
  return OrderDetailSchema.parse({ ...base, channel: 'voice', ...changes });
}

function text(order: OrderDetail, copy: ReceiptCopy): string[] {
  return receiptToText(renderReceipt({ order, restaurant, bon_type: 'initial', copy }));
}

describe('the minutes read out on the receipt', () => {
  it('shows "ca. 35 Min (KI)" in place of the time when no time is confirmed', () => {
    const order = withQuoted(takeawayWithoutTime, {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });
    const rendered = text(order, 'single');

    expect(rendered.slice(0, 5)).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 4',
      'WB.               M I T N E H M E N',
      QUOTED_LINE,
      '... Eingang   Mi 11.11.2026 · 19:55 Uhr · KI-Telefon',
    ]);
    expect(rendered).not.toContain(WITHOUT_TIME_LINE);
  });

  it.each(['station', 'fahrer_kunde'] as const)('shows it on the %s copy of a delivery', (copy) => {
    const order = withQuoted(deliveryNow, {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });
    const rendered = text(order, copy);
    expect(rendered).toContain(QUOTED_LINE);
    expect(rendered).not.toContain(WITHOUT_TIME_LINE);
  });

  it('shows the confirmed time instead once a time is confirmed', () => {
    const order = withQuoted(deliveryNow, { quoted_minutes: 35 });
    const rendered = text(order, 'station');

    expect(rendered).toContain('WB. F ü r                         2 0 : 2 7   U h r');
    expect(rendered.some((line) => line.includes('( K I )'))).toBe(false);
    expect(rendered.some((line) => line.includes('c a .'))).toBe(false);
  });

  it('keeps "Ohne Zeitangabe" when nothing was read out', () => {
    const order = withQuoted(takeawayWithoutTime, { quoted_minutes: null });
    const rendered = text(order, 'single');

    expect(rendered[3]).toBe(WITHOUT_TIME_LINE);
    expect(rendered.some((line) => line.includes('( K I )'))).toBe(false);
  });

  it('shows it on a reprint as well', () => {
    const order = withQuoted(takeawayWithoutTime, {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });
    const rendered = receiptToText(
      renderReceipt({
        order,
        restaurant,
        copy: 'single',
        bon_type: 'reprint',
        reprint: { reprinted_at: '2026-11-11T19:05:00.000Z', first_printed_at: null },
      }),
    );
    expect(rendered).toContain(QUOTED_LINE);
  });
});

// Die Website nennt dem Gast ihre Zeit selbst (ADR 0081 Punkte 1 und 8): Auf dem Bon steht dieselbe Zahl, aber als
// Zeit der Website, nicht der KI; der Eingang nennt den Kanal „Website“.
describe('the minutes shown on the website', () => {
  const WEBSITE_QUOTED_LINE = 'WB. c a .   3 5   M i n   ( W e b s i t e )';

  function fromWebsite(base: OrderDetail, changes: Record<string, unknown>): OrderDetail {
    return OrderDetailSchema.parse({ ...base, channel: 'website', ...changes });
  }

  it('shows "ca. 35 Min (Website)" and the channel Website when no time is confirmed', () => {
    const order = fromWebsite(takeawayWithoutTime, {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });
    const rendered = text(order, 'single');

    expect(rendered.slice(0, 5)).toEqual([
      '[logo]',
      'WB.                 N r .   4 1 4',
      'WB.               M I T N E H M E N',
      WEBSITE_QUOTED_LINE,
      '... Eingang      Mi 11.11.2026 · 19:55 Uhr · Website',
    ]);
    expect(rendered.some((line) => line.includes('( K I )'))).toBe(false);
    expect(rendered.some((line) => line.includes('KI-Telefon'))).toBe(false);
  });

  it.each(['station', 'fahrer_kunde'] as const)('shows it on the %s copy of a delivery', (copy) => {
    const order = fromWebsite(deliveryNow, {
      quoted_minutes: 35,
      due_at: null,
      confirmed_minutes: null,
    });
    expect(text(order, copy)).toContain(WEBSITE_QUOTED_LINE);
  });

  it('shows the confirmed time instead once a time is confirmed, and still the channel Website', () => {
    const order = fromWebsite(deliveryNow, { quoted_minutes: 35 });
    const rendered = text(order, 'station');

    expect(rendered).toContain('WB. F ü r                         2 0 : 2 7   U h r');
    expect(rendered.some((line) => line.includes('c a .'))).toBe(false);
    expect(
      rendered.some((line) => line.startsWith('... Eingang') && line.endsWith('· Website')),
    ).toBe(true);
  });
});
