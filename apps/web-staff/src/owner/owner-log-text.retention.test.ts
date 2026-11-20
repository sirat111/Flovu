import { describe, expect, it } from 'vitest';
import type { OwnerLogChange } from '@fluvo/schemas';
import { ownerLogText } from './owner-log-text';

// Die Zeile des Protokolls, wenn der Inhaber eine Loeschfrist geaendert hat (ADR 0066): je geaenderter Frist neue und
// alte Monate, eine unveraenderte Frist fehlt.

describe('ownerLogText for a changed retention time', () => {
  it('names both times when both changed', () => {
    const change: OwnerLogChange = {
      type: 'tenant.retention_changed',
      customer_entry_months: { from: 24, to: 12 },
      order_customer_data_months: { from: 24, to: 18 },
    };
    expect(ownerLogText(change)).toBe(
      'Löschfrist geändert: Kundeneintrag 12 statt 24 Monate, Kundendaten in Bestellungen 18 statt 24 Monate',
    );
  });

  it('names only the time that changed', () => {
    const change: OwnerLogChange = {
      type: 'tenant.retention_changed',
      customer_entry_months: null,
      order_customer_data_months: { from: 12, to: 6 },
    };
    expect(ownerLogText(change)).toBe(
      'Löschfrist geändert: Kundendaten in Bestellungen 6 statt 12 Monate',
    );
  });
});
