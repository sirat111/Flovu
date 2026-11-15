import { describe, expect, it } from 'vitest';
import type { OwnerLogChange } from '@fluvo/schemas';
import { ownerLogOrderId, ownerLogText } from './owner-log-text';

// Die Zeile des Protokolls, wenn der Inhaber den Hinweis auf eine unvollständig gespeicherte Bestellung als gesehen
// markiert hat: nur die Nummer, nie Kundendaten. Die Person steht wie bei jeder Zeile daneben. Erfundene Werte.

const order = { id: 'bbbbbbbb-0000-4000-8000-000000000115', number: '0412' };

describe('ownerLogText for a reviewed incomplete order', () => {
  it('says which order was marked as seen', () => {
    const change: OwnerLogChange = { type: 'order.incomplete_reviewed', order };
    expect(ownerLogText(change)).toBe('Unvollständige Bestellung 0412 als gesehen markiert');
  });

  it('says so when the number cannot be read', () => {
    const change: OwnerLogChange = {
      type: 'order.incomplete_reviewed',
      order: { ...order, number: null },
    };
    expect(ownerLogText(change)).toBe('Eine unvollständige Bestellung als gesehen markiert');
  });

  it('offers no way to open it: an incompletely saved order cannot be shown (Q84)', () => {
    expect(ownerLogOrderId({ type: 'order.incomplete_reviewed', order })).toBeNull();
  });
});
