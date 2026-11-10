import { describe, expect, it } from 'vitest';
// Bestellstatus als String-Literal-Union aus dem Schema (K3, kein DB-ENUM) und die abgeleiteten
// Mengen OPEN_STATES/TERMINAL_STATES an EINER Stelle (K3-Vorgabe, fluvo-core-domain).
import { COMPLETED_STATES, OPEN_STATES, OrderStatusSchema, TERMINAL_STATES } from '@fluvo/schemas';

// Die fuenf Zustaende des Piloten (K3): received offen, die vier Enden terminal.
const ALL = ['received', 'delivered', 'handed_over', 'ended_unpaid', 'cancelled'] as const;

describe('OrderStatusSchema', () => {
  it.each(ALL)('accepts the pilot status %s', (status) => {
    expect(OrderStatusSchema.safeParse(status).success).toBe(true);
  });

  it('rejects unknown or full-chain states not yet in the pilot', () => {
    for (const s of ['in_kitchen', 'ready', 'out_for_delivery', 'settled', 'paid', '']) {
      expect(OrderStatusSchema.safeParse(s).success).toBe(false);
    }
  });
});

describe('OPEN_STATES / TERMINAL_STATES (derived in one place)', () => {
  it('has received as the only open state in the pilot', () => {
    expect([...OPEN_STATES]).toEqual(['received']);
  });

  it('has exactly the four ends as terminal', () => {
    expect(new Set(TERMINAL_STATES)).toEqual(
      new Set(['delivered', 'handed_over', 'ended_unpaid', 'cancelled']),
    );
  });

  it('partitions every status into exactly one of open or terminal (disjoint union)', () => {
    const open = new Set<string>(OPEN_STATES);
    const terminal = new Set<string>(TERMINAL_STATES);
    // jede Statusform ist genau einmal abgedeckt
    for (const s of ALL) {
      expect(open.has(s) !== terminal.has(s)).toBe(true);
    }
    // keine Ueberschneidung, Vereinigung == alle
    for (const s of open) expect(terminal.has(s)).toBe(false);
    expect(new Set([...open, ...terminal])).toEqual(new Set(ALL));
  });
});

describe('COMPLETED_STATES', () => {
  it('are the ends with a handover: delivered and handed over (ADR 0033)', () => {
    expect(new Set(COMPLETED_STATES)).toEqual(new Set(['delivered', 'handed_over']));
  });

  it('is a subset of TERMINAL_STATES, never open', () => {
    const terminal = new Set<string>(TERMINAL_STATES);
    for (const s of COMPLETED_STATES) {
      expect(terminal.has(s)).toBe(true);
      expect(OPEN_STATES.includes(s)).toBe(false);
    }
  });
});
