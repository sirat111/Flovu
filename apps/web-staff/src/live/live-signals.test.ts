import { describe, expect, it } from 'vitest';
import { callbackId, liveState } from './live.test-support';
import { INITIAL_SIGNALS, liveReducer, type LiveAction, type LiveSignals } from './live-signals';

// Gleiche Antworten kommen alle paar Sekunden; nur ein Unterschied darf die Hülle neu zeichnen.

const answered = (state = liveState(), away = false): LiveAction => ({
  type: 'answered',
  state,
  away,
});
const after = (...actions: LiveAction[]): LiveSignals =>
  actions.reduce(liveReducer, INITIAL_SIGNALS);
const FULL = {
  ringing_count: 2,
  open_callback_ids: [callbackId(2), callbackId(1)],
  open_callback_count: 2,
};
const LATER = '2026-10-06T17:42:05.000Z';

describe('gleiche Antwort', () => {
  it.each([false, true])('gibt denselben Stand zurück (andere Ansicht: %s)', (away) => {
    const signals = after(answered(liveState(FULL)));
    expect(liveReducer(signals, answered(liveState({ ...FULL, checked_at: LATER }), away))).toBe(
      signals,
    );
  });

  it('gibt auch während des Stummseins denselben Stand zurück', () => {
    const signals = after(answered(liveState(FULL)), { type: 'quiet', on: true });
    expect(liveReducer(signals, answered(liveState({ ...FULL, checked_at: LATER })))).toBe(signals);
  });

  it.each([
    ['orders_revision', { orders_revision: 'orders-2' }],
    ['callbacks_revision', { callbacks_revision: 'callbacks-2' }],
    ['ringing_count', { ringing_count: 1 }],
    ['open_callback_count', { open_callback_count: 3 }],
    ['open_callback_ids', { open_callback_ids: [callbackId(3), callbackId(1)] }],
  ])('übernimmt einen Unterschied in %s', (_field, change) => {
    const signals = after(answered(liveState(FULL)));
    const next = liveState({ ...FULL, ...change });
    expect(liveReducer(signals, answered(next)).state).toEqual(next);
  });

  it.each([
    ['nach einer gescheiterten Abfrage', { type: 'failed' }],
    ['nach einem Ausfall der Verbindung', { type: 'offline' }],
  ] as const)('zählt %s trotzdem', (_when, action) => {
    const signals = after(answered(), action);
    expect(liveReducer(signals, answered())).toMatchObject({ answered: true, failed: false });
  });
});

describe('Stummsein', () => {
  it('beginnt nur, wenn etwas klingelt', () => {
    const signals = after(answered());
    expect(liveReducer(signals, { type: 'quiet', on: true })).toBe(signals);
  });
});
