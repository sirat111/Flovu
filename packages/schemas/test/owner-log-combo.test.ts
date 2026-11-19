import { describe, expect, it } from 'vitest';
import { OwnerLogEntrySchema } from '@fluvo/schemas';

// Kombis im Protokoll des Inhabers (ADR 0065 Nachtrag 2026-11-19, ADR 0052): Eine Anlage mit Gesamtpreis von Hand und
// eine Änderung nennen die Kombis der Fassung, je Gruppe den heutigen Namen des Angebots aus den Stammdaten (`null`:
// nicht mehr lesbar) — gespeichert ist nur die ID. Pflichtfeld, leer ohne Kombi; kein Betrag. Erfundene Werte.

const ORDER = { id: 'bbbbbbbb-0000-4000-8000-000000000501', number: '0501' };

function row(change: Record<string, unknown>) {
  return {
    id: 'aaaaaaaa-0000-4000-8000-000000000501',
    at: '2026-11-16T11:00:00.000Z',
    area: 'orders',
    actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    warning_confirmed: false,
    change,
  };
}

const AMENDED = { type: 'order.amended', order: ORDER, revision: 2, manual_total_cleared: false };
const CREATED = { type: 'order.created', order: ORDER };

describe('combos in an order row of the owner log', () => {
  it.each([
    ['change', AMENDED],
    ['creation with a price set by hand', CREATED],
  ])('names the combos of a %s, an unreadable one as null', (_label, change) => {
    const parsed = OwnerLogEntrySchema.parse(
      row({ ...change, combos: ['Pizza-Party (erfunden)', null] }),
    );

    expect(parsed.change).toMatchObject({ combos: ['Pizza-Party (erfunden)', null] });
    expect(OwnerLogEntrySchema.safeParse(row({ ...change, combos: [] })).success).toBe(true);
  });

  it.each([
    ['change', AMENDED],
    ['creation with a price set by hand', CREATED],
  ])('requires the field on a %s and carries no amount', (_label, change) => {
    expect(OwnerLogEntrySchema.safeParse(row(change)).success).toBe(false);
    expect(
      OwnerLogEntrySchema.safeParse(row({ ...change, combos: [{ name: 'x', price: 1240 }] }))
        .success,
    ).toBe(false);
  });
});
