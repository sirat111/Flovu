import {
  acceptWithOrder,
  decideInbound,
  isPausedByDevice,
  RETELL_TEMPLATE_VERSION,
  type InboundState,
} from '@fluvo/module-voice';
import type { OpeningCheck } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Entscheidung vor dem Abheben (funktionen.md §2), rein und ohne Datenbank. Feste Reihenfolge: Sperre → KI nicht
// aktiv → ausserhalb der Oeffnungszeit → Tablet nicht erreichbar → Flut-Bremse → Bestell-Agent. Bei „KI aus“ und
// „geschlossen“ stellt der Notfall-Agent durch, umstellbar auf „ablehnen“. Jede Annahme nennt die zuletzt
// veroeffentlichte Version des Agenten; ohne eine nimmt der Bestell-Agent nie an. Erfundene IDs und Nummern.

const ORDER_AGENT = 'agent_unecht_bestellung';
const FALLBACK_AGENT = 'agent_unecht_notfall';
const ORDER = {
  agent_id: ORDER_AGENT,
  published_version: 4,
  published_template_version: 13,
} as const;
const FALLBACK = {
  agent_id: FALLBACK_AGENT,
  published_version: 0,
  published_template_version: 2,
} as const;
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
    agents: { order: ORDER, fallback: FALLBACK },
    transferPhone: TRANSFER_PHONE,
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
  it('accepts with the published version of the order agent and the variables the template uses', () => {
    expect(decideInbound(state())).toEqual({
      kind: 'accept_order',
      reason: 'open',
      agent_id: ORDER_AGENT,
      agent_version: 4,
      variables: { quote_id: '', transfer_number: TRANSFER_PHONE },
    });
  });

  it('four calls in progress still leave room for a fifth', () => {
    expect(decideInbound(state({ activeOrderCalls: 4 }))).toMatchObject({
      kind: 'accept_order',
      agent_id: ORDER_AGENT,
    });
  });
});

// Die zweite Nummer braucht je Anruf nur der Bestell-Agent (ADR 0067): Der Notfall-Agent traegt sie selbst, und eine
// Ablehnung oder leere Antwort hat keinen, der sie benutzt.
describe('decideInbound — the second number goes only to the order agent', () => {
  it.each<[string, Partial<InboundState>]>([
    ['the fallback agent for a switched-off AI', { aiIntakeActive: false }],
    ['the fallback agent for an unreachable tablet', { intakeDeviceReachable: false }],
    [
      'the fallback agent for an unpublished order agent',
      {
        agents: {
          order: {
            agent_id: ORDER_AGENT,
            published_version: null,
            published_template_version: null,
          },
          fallback: FALLBACK,
        },
      },
    ],
    ['a blocked number', { blocked: true }],
    ['a missing order agent', { agents: { order: null, fallback: FALLBACK } }],
  ])('%s carries none', (_label, overrides) => {
    const decision = decideInbound(state(overrides));
    expect(decision.kind).not.toBe('accept_order');
    expect(JSON.stringify(decision)).not.toContain('23125');
  });
});

// Erst ab Vorlage 13 stellt der Bestell-Agent selbst durch. Hoert der Gast noch eine aeltere, bleibt die Nummer beim
// Server: Retell bekommt nur, was die veroeffentlichte Vorlage benutzt.
describe('decideInbound — the second number waits for a published template that transfers', () => {
  const published = (template: number): Partial<InboundState> => ({
    agents: { order: { ...ORDER, published_template_version: template }, fallback: FALLBACK },
  });

  it.each([1, 12])('published with template %i: the order agent takes the call without it', (v) => {
    expect(decideInbound(state(published(v)))).toEqual({
      kind: 'accept_order',
      reason: 'open',
      agent_id: ORDER_AGENT,
      agent_version: 4,
      variables: { quote_id: '' },
    });
  });

  it.each([13, 14, RETELL_TEMPLATE_VERSION])('published with template %i: it goes along', (v) => {
    expect(decideInbound(state(published(v)))).toMatchObject({
      kind: 'accept_order',
      variables: { quote_id: '', transfer_number: TRANSFER_PHONE },
    });
  });

  it('a missing second number turns away only an order agent that would need it', () => {
    const agents = (template: number) => ({
      order: { ...ORDER, published_template_version: template },
      fallback: FALLBACK,
    });
    expect(acceptWithOrder(agents(12), null)).toMatchObject({
      kind: 'accept_order',
      variables: { quote_id: '' },
    });
    expect(acceptWithOrder(agents(13), null)).toEqual({
      kind: 'empty',
      reason: 'transfer_phone_missing',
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
      agent_version: 0,
    });
  });

  it('closed comes after the AI switch: the fallback agent transfers', () => {
    expect(
      decideInbound(state({ ...EVERYTHING_WRONG, blocked: false, aiIntakeActive: true })),
    ).toEqual({
      kind: 'accept_fallback',
      reason: 'closed',
      agent_id: FALLBACK_AGENT,
      agent_version: 0,
    });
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
      agent_version: 0,
    });
  });

  it('the flood limit comes last: the sixth call goes to the fallback agent', () => {
    expect(decideInbound(state({ activeOrderCalls: 5 }))).toEqual({
      kind: 'accept_fallback',
      reason: 'flood_limit',
      agent_id: FALLBACK_AGENT,
      agent_version: 0,
    });
    expect(decideInbound(state({ activeOrderCalls: 9 }))).toMatchObject({
      kind: 'accept_fallback',
      reason: 'flood_limit',
    });
  });
});

describe('isPausedByDevice — whether the silent tablet alone keeps the AI from the call', () => {
  it('names the silence also when the decision names a gap of the setup', () => {
    const silent = { intakeDeviceReachable: false } as const;
    expect(isPausedByDevice(state(silent))).toBe(true);
    expect(isPausedByDevice(state({ ...silent, transferPhone: null }))).toBe(true);
    expect(isPausedByDevice(state({ ...silent, agents: { order: ORDER, fallback: null } }))).toBe(
      true,
    );
    expect(isPausedByDevice(state({ ...silent, activeOrderCalls: 5 }))).toBe(true);
  });

  it.each([
    ['the tablet is there', {}],
    ['blocked', { intakeDeviceReachable: false, blocked: true }],
    ['switched off', { intakeDeviceReachable: false, aiIntakeActive: false }],
    ['closed', { intakeDeviceReachable: false, opening: CLOSED }],
    ['only the flood limit', { activeOrderCalls: 5 }],
  ] satisfies ReadonlyArray<readonly [string, Partial<InboundState>]>)(
    'is not said when another check comes first: %s',
    (_label, overrides) => {
      expect(isPausedByDevice(state(overrides))).toBe(false);
    },
  );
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
      agent_version: 0,
    });
    expect(decideInbound(state({ activeOrderCalls: 5, unavailableAction: 'reject' }))).toEqual({
      kind: 'accept_fallback',
      reason: 'flood_limit',
      agent_id: FALLBACK_AGENT,
      agent_version: 0,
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
    expect(decideInbound(state({ agents: { order: null, fallback: FALLBACK } }))).toEqual({
      kind: 'empty',
      reason: 'agent_missing',
    });
  });

  it('without an active fallback agent, when the fallback agent would take the call', () => {
    expect(
      decideInbound(
        state({ intakeDeviceReachable: false, agents: { order: ORDER, fallback: null } }),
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

describe('decideInbound — an agent without a published version', () => {
  const UNPUBLISHED_ORDER = {
    agent_id: ORDER_AGENT,
    published_version: null,
    published_template_version: null,
  } as const;
  const UNPUBLISHED_FALLBACK = {
    agent_id: FALLBACK_AGENT,
    published_version: null,
    published_template_version: null,
  } as const;

  it('an order agent never published takes no call: the fallback agent does, with its reason', () => {
    expect(
      decideInbound(state({ agents: { order: UNPUBLISHED_ORDER, fallback: FALLBACK } })),
    ).toEqual({
      kind: 'accept_fallback',
      reason: 'agent_unpublished',
      agent_id: FALLBACK_AGENT,
      agent_version: 0,
    });
  });

  it('a fallback agent never published is not named: the agent at the number takes the call', () => {
    for (const overrides of [
      { aiIntakeActive: false, agents: { order: ORDER, fallback: UNPUBLISHED_FALLBACK } },
      { agents: { order: UNPUBLISHED_ORDER, fallback: UNPUBLISHED_FALLBACK } },
    ]) {
      expect(decideInbound(state(overrides))).toEqual({
        kind: 'empty',
        reason: 'agent_unpublished',
      });
    }
  });

  it('an unpublished fallback agent does not keep the order agent from taking the call', () => {
    expect(
      decideInbound(state({ agents: { order: ORDER, fallback: UNPUBLISHED_FALLBACK } })),
    ).toMatchObject({ kind: 'accept_order', agent_version: 4 });
  });
});
