import { describe, expect, it } from 'vitest';
import type { CallbackTicketList } from '@fluvo/schemas';
import { listOf, ticket, ticketId } from './callback.test-support';
import {
  INITIAL_CALLBACKS,
  callbacksReducer,
  hasLeftList,
  openCountOf,
  visibleTickets,
  type CallbackAction,
  type CallbacksState,
} from './callback-state';

// Was aus den Antworten des Servers und den eigenen Handgriffen sichtbar ist. Rein: kein Netz, keine Uhr.

function after(...actions: CallbackAction[]): CallbacksState {
  return actions.reduce(callbacksReducer, INITIAL_CALLBACKS);
}

const loaded = (list: CallbackTicketList): CallbackAction => ({ type: 'loaded', list });
const ids = (state: CallbacksState) => visibleTickets(state).map((t) => t.ticket_id);

describe('neue Zettel', () => {
  it('sagt beim ersten Laden nichts und markiert nichts als neu', () => {
    const state = after(loaded(listOf([ticket(1), ticket(2)])));
    expect(state.said).toBeNull();
    expect(state.fresh.size).toBe(0);
  });

  it('sagt einen neuen Zettel mit Grund und Anzahl an, ohne Nummer', () => {
    const state = after(
      loaded(listOf([ticket(1)])),
      loaded(listOf([ticket(1), ticket(2, { reason: 'complaint' })])),
    );
    expect(state.said?.text).toBe('Neuer Rückruf: Beschwerde. 2 offene Rückrufe.');
    expect([...state.fresh]).toEqual([ticketId(2)]);
  });

  it('fasst mehrere neue in einer Ansage zusammen', () => {
    const state = after(
      loaded(listOf([ticket(1)])),
      loaded(listOf([ticket(1), ticket(2), ticket(3)])),
    );
    expect(state.said?.text).toBe('2 neue Rückrufe. 3 offene Rückrufe.');
  });

  it('sagt denselben Zettel bei der nächsten Abfrage nicht noch einmal an', () => {
    const two = listOf([ticket(1), ticket(2)]);
    const first = after(loaded(listOf([ticket(1)])), loaded(two));
    const second = callbacksReducer(first, loaded(listOf(two.open)));
    expect(second.said).toBe(first.said);
  });

  it('hält einen älteren, der hinter dem Deckel der Liste hervorkommt, nicht für neu', () => {
    const state = after(
      loaded(listOf([ticket(5)], { open_more: 1 })),
      loaded(listOf([ticket(4, { created_at: '2026-10-06T16:00:00.000Z' })])),
    );
    expect(state.said).toBeNull();
    expect(state.fresh.size).toBe(0);
  });

  it('nimmt „neu“ weg, sobald der Zettel geöffnet war', () => {
    const state = after(loaded(listOf([])), loaded(listOf([ticket(1)])), {
      type: 'opened',
      ticketId: ticketId(1),
    });
    expect(state.fresh.size).toBe(0);
  });
});

describe('erledigen', () => {
  const start = loaded(listOf([ticket(1), ticket(2)], { open_more: 3 }));
  const resolve: CallbackAction = { type: 'resolve', ticket: ticket(1) };
  const sending: CallbackAction = { type: 'sending', ticketId: ticketId(1) };

  it('nimmt den Zettel sofort aus der Liste und zählt ihn nicht mehr', () => {
    const state = after(start, resolve);
    expect(ids(state)).toEqual([ticketId(2)]);
    expect(openCountOf(state)).toBe(4);
    expect(state.said?.text).toBe('Rückruf erledigt. Rückgängig möglich.');
  });

  it('zeigt ihn mit „Rückgängig“ an seinem Platz wieder', () => {
    const state = after(start, resolve, { type: 'undo' });
    expect(ids(state)).toEqual([ticketId(1), ticketId(2)]);
    expect(state.undo).toBeNull();
    expect(state.said?.text).toBe('Rückruf wieder offen.');
  });

  it('behauptet nach „Rückgängig“ nicht „offen“, wenn ihn inzwischen jemand anders erledigt hat', () => {
    const state = after(start, resolve, loaded(listOf([ticket(2)])), { type: 'undo' });
    expect(state.said?.text).toBe('Der Rückruf ist inzwischen an anderer Stelle erledigt.');
  });

  it('lässt ihn verborgen, auch wenn eine ältere Abfrage ihn noch offen nennt', () => {
    const state = after(
      start,
      resolve,
      sending,
      { type: 'settled', ticketId: ticketId(1) },
      loaded(listOf([ticket(1), ticket(2)])),
    );
    expect(ids(state)).toEqual([ticketId(2)]);
  });

  it.each([
    ['rejected', 'Der Rückruf ist nicht erledigt und steht wieder in der Liste.'],
    ['unclear', 'Offen, ob der Rückruf erledigt ist. Er steht wieder in der Liste.'],
  ] as const)('zeigt ihn nach „%s“ wieder und sagt es', (kind, said) => {
    const state = after(start, resolve, sending, { type: 'failed', ticketId: ticketId(1), kind });
    expect(ids(state)).toEqual([ticketId(1), ticketId(2)]);
    expect([...state.failures]).toEqual([[ticketId(1), kind]]);
    expect(state.said?.text).toBe(said);
  });

  it('nimmt den Hinweis zurück, sobald der Server den Zettel nicht mehr offen nennt', () => {
    const failed = after(start, resolve, sending, {
      type: 'failed',
      ticketId: ticketId(1),
      kind: 'unclear',
    });
    expect(callbacksReducer(failed, start).failures.size).toBe(1);
    expect(callbacksReducer(failed, loaded(listOf([ticket(2)]))).failures.size).toBe(0);
    expect(callbacksReducer(failed, resolve).failures.size).toBe(0);
  });

  it('merkt sich jeden gescheiterten für sich', () => {
    const state = after(
      start,
      { type: 'failed', ticketId: ticketId(1), kind: 'unclear' },
      { type: 'failed', ticketId: ticketId(2), kind: 'rejected' },
    );
    expect([...state.failures]).toEqual([
      [ticketId(1), 'unclear'],
      [ticketId(2), 'rejected'],
    ]);
  });
});

describe('fehlt in der Liste', () => {
  const missing = ticket(1, { created_at: '2026-10-06T16:00:00.000Z' });

  it('heißt erledigt oder gelöscht, wenn der Server alle nennt', () => {
    expect(hasLeftList(after(loaded(listOf([ticket(2)]))), missing)).toBe(true);
  });

  it('heißt nichts, wenn der Zettel hinter dem Deckel der Liste stehen kann', () => {
    expect(hasLeftList(after(loaded(listOf([ticket(2)], { open_more: 1 }))), missing)).toBe(false);
  });
});
