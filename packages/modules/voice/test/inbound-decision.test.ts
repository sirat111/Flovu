import { decideInbound, type InboundState } from '@fluvo/module-voice';
import type { OpeningCheck } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Entscheidung vor dem Abheben (funktionen.md §2), rein und ohne Datenbank. Feste Reihenfolge: Sperre → KI nicht
// aktiv → ausserhalb der Oeffnungszeit → Tablet nicht erreichbar → Flut-Bremse → Bestell-Agent. Bei „KI aus“ und
// „geschlossen“ stellt der Notfall-Agent durch, umstellbar auf „ablehnen“. Erfundene IDs und Nummern.

const ORDER_AGENT = 'agent_unecht_bestellung';
const FALLBACK_AGENT = 'agent_unecht_notfall';
const TRANSFER_PHONE = '+493023125077';

const OPEN: OpeningCheck = { outcome: 'open', next_step: 'proceed', open_until: '22:00' };
const CLOSED: OpeningCheck = {
  outcome: 'closed',
  next_step: 'inform_closed',
  reopens_at: '2026-12-02T10:00:00.000Z',
  timezone: 'Europe/Berlin',
};

function state(overrides: Partial<InboundState> = {}): InboundState {
  return {
    blocked: false,
    aiIntakeActive: true,
    opening: OPEN,
    intakeDeviceReachable: true,
    activeOrderCalls: 0,
    floodLimit: 5,
    unavailableAction: 'transfer',
    agents: { order: ORDER_AGENT, fallback: FALLBACK_AGENT },
    transferPhone: TRANSFER_PHONE,
    callerNumberKnown: true,
    paymentText: 'Bezahlt wird bar beim Fahrer.',
    orderTypesNow: 'pickup,delivery',
    ...overrides,
  };
}

// Alles, was gegen eine Annahme spricht, auf einmal: Die Reihenfolge entscheidet, welcher Grund gewinnt.
const EVERYTHING_WRONG: Partial<InboundState> = {
  blocked: true,
  aiIntakeActive: false,
  opening: CLOSED,
  intakeDeviceReachable: false,
  activeOrderCalls: 5,
};

describe('decideInbound — the order agent takes the call when nothing speaks against it', () => {
  it('accepts with the order agent and all variables, as strings', () => {
    expect(decideInbound(state())).toEqual({
      kind: 'accept_order',
      reason: 'open',
      agent_id: ORDER_AGENT,
      variables: {
        caller_number_known: 'ja',
        payment_text: 'Bezahlt wird bar beim Fahrer.',
        transfer_number: TRANSFER_PHONE,
        open_until: '22:00',
        order_types_now: 'pickup,delivery',
        quote_id: '',
      },
    });
  });

  it('says "nein" when no caller number was sent, never the number itself', () => {
    const decision = decideInbound(state({ callerNumberKnown: false }));
    expect(decision).toMatchObject({
      kind: 'accept_order',
      variables: { caller_number_known: 'nein' },
    });
  });

  it('the variables are exactly these six, each a string', () => {
    const decision = decideInbound(state());
    if (decision.kind !== 'accept_order')
      throw new Error(`expected accept_order, got ${decision.kind}`);
    expect(Object.keys(decision.variables).sort()).toEqual([
      'caller_number_known',
      'open_until',
      'order_types_now',
      'payment_text',
      'quote_id',
      'transfer_number',
    ]);
    for (const value of Object.values(decision.variables)) expect(typeof value).toBe('string');
  });

  it('four calls in progress still leave room for a fifth', () => {
    expect(decideInbound(state({ activeOrderCalls: 4 }))).toMatchObject({
      kind: 'accept_order',
      agent_id: ORDER_AGENT,
    });
  });
});

describe('decideInbound — fixed order of the checks', () => {
  it('a blocked number is rejected before every other check, even when transferring is set', () => {
    expect(decideInbound(state(EVERYTHING_WRONG))).toEqual({ kind: 'reject', reason: 'blocked' });
    expect(decideInbound(state({ blocked: true }))).toEqual({ kind: 'reject', reason: 'blocked' });
  });

  it('AI switched off comes next: the fallback agent transfers', () => {
    expect(decideInbound(state({ ...EVERYTHING_WRONG, blocked: false }))).toEqual({
      kind: 'accept_fallback',
      reason: 'ai_inactive',
      agent_id: FALLBACK_AGENT,
    });
  });

  it('closed comes after the AI switch: the fallback agent transfers', () => {
    expect(
      decideInbound(state({ ...EVERYTHING_WRONG, blocked: false, aiIntakeActive: true })),
    ).toEqual({ kind: 'accept_fallback', reason: 'closed', agent_id: FALLBACK_AGENT });
  });

  it('an unreachable tablet comes after the opening hours', () => {
    expect(
      decideInbound(
        state({ ...EVERYTHING_WRONG, blocked: false, aiIntakeActive: true, opening: OPEN }),
      ),
    ).toEqual({
      kind: 'accept_fallback',
      reason: 'intake_device_unreachable',
      agent_id: FALLBACK_AGENT,
    });
  });

  it('the flood limit comes last: the sixth call goes to the fallback agent', () => {
    expect(decideInbound(state({ activeOrderCalls: 5 }))).toEqual({
      kind: 'accept_fallback',
      reason: 'flood_limit',
      agent_id: FALLBACK_AGENT,
    });
    expect(decideInbound(state({ activeOrderCalls: 9 }))).toMatchObject({
      kind: 'accept_fallback',
      reason: 'flood_limit',
    });
  });
});

describe('decideInbound — switched to rejecting when off or closed', () => {
  it('AI switched off is rejected', () => {
    expect(decideInbound(state({ aiIntakeActive: false, unavailableAction: 'reject' }))).toEqual({
      kind: 'reject',
      reason: 'ai_inactive',
    });
  });

  it('closed is rejected', () => {
    expect(decideInbound(state({ opening: CLOSED, unavailableAction: 'reject' }))).toEqual({
      kind: 'reject',
      reason: 'closed',
    });
  });

  it('an unreachable tablet and the flood limit still go to the fallback agent', () => {
    expect(
      decideInbound(state({ intakeDeviceReachable: false, unavailableAction: 'reject' })),
    ).toEqual({
      kind: 'accept_fallback',
      reason: 'intake_device_unreachable',
      agent_id: FALLBACK_AGENT,
    });
    expect(decideInbound(state({ activeOrderCalls: 5, unavailableAction: 'reject' }))).toEqual({
      kind: 'accept_fallback',
      reason: 'flood_limit',
      agent_id: FALLBACK_AGENT,
    });
  });
});

describe('decideInbound — incomplete setup answers empty, the agent at the number takes the call', () => {
  it('without a second number of the restaurant', () => {
    expect(decideInbound(state({ transferPhone: null }))).toEqual({
      kind: 'empty',
      reason: 'transfer_phone_missing',
    });
    expect(decideInbound(state({ transferPhone: null, aiIntakeActive: false }))).toEqual({
      kind: 'empty',
      reason: 'transfer_phone_missing',
    });
  });

  it('a blocked number is still rejected without a second number', () => {
    expect(decideInbound(state({ transferPhone: null, blocked: true }))).toEqual({
      kind: 'reject',
      reason: 'blocked',
    });
  });

  it('without an active order agent, when the order agent would take the call', () => {
    expect(decideInbound(state({ agents: { order: null, fallback: FALLBACK_AGENT } }))).toEqual({
      kind: 'empty',
      reason: 'agent_missing',
    });
  });

  it('without an active fallback agent, when the fallback agent would take the call', () => {
    expect(
      decideInbound(
        state({ intakeDeviceReachable: false, agents: { order: ORDER_AGENT, fallback: null } }),
      ),
    ).toEqual({ kind: 'empty', reason: 'agent_missing' });
  });

  it('a rejection needs no agent and no second number', () => {
    expect(
      decideInbound(
        state({
          aiIntakeActive: false,
          unavailableAction: 'reject',
          agents: { order: null, fallback: null },
        }),
      ),
    ).toEqual({ kind: 'reject', reason: 'ai_inactive' });
  });
});
