import {
  AiIntakeDecisionSchema,
  AiIntakeReadResponseSchema,
  AiIntakeStateSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Ob die Telefon-KI gerade Anrufe annimmt (FA-13, Q15): eingeschaltet und geoeffnet ergibt `active`, ausgeschaltet
// `switched_off`, eingeschaltet ausserhalb der Oeffnungszeit `closed`. Der Zustand nennt dazu den Schalter und die
// Oeffnung in derselben Form wie die Oeffnungspruefung des Kerns. Erfundene Zeitpunkte.

const OPEN = { outcome: 'open', next_step: 'proceed', open_until: '22:00' } as const;
const CLOSED = {
  outcome: 'closed',
  next_step: 'inform_closed',
  reopens_at: '2026-12-15T16:00:00.000Z',
  timezone: 'Europe/Berlin',
} as const;

describe('AiIntakeDecisionSchema', () => {
  it('knows exactly active, switched_off and closed', () => {
    expect(AiIntakeDecisionSchema.options).toEqual(['active', 'switched_off', 'closed']);
  });

  it.each(['paused', 'on', 'off', '', 'ACTIVE'])('rejects %j', (value) => {
    expect(AiIntakeDecisionSchema.safeParse(value).success).toBe(false);
  });
});

describe('AiIntakeStateSchema', () => {
  it('reads an active state with the running opening window', () => {
    const state = { decision: 'active', switched_on: true, opening: OPEN };
    expect(AiIntakeStateSchema.parse(state)).toEqual(state);
  });

  it('reads a closed state with the next opening in UTC and the zone of the restaurant', () => {
    const state = { decision: 'closed', switched_on: true, opening: CLOSED };
    expect(AiIntakeStateSchema.parse(state)).toEqual(state);
  });

  it('reads a switched-off state, open or closed', () => {
    for (const opening of [OPEN, CLOSED]) {
      const state = { decision: 'switched_off', switched_on: false, opening };
      expect(AiIntakeStateSchema.parse(state)).toEqual(state);
    }
  });

  it('reads a closed state without a next opening when no hours are maintained', () => {
    const state = {
      decision: 'closed',
      switched_on: true,
      opening: { ...CLOSED, reopens_at: null },
    };
    expect(AiIntakeStateSchema.parse(state)).toEqual(state);
  });

  it.each([
    ['an unknown field', { decision: 'active', switched_on: true, opening: OPEN, tenant_id: 'x' }],
    ['the switch as text', { decision: 'active', switched_on: 'true', opening: OPEN }],
    ['a missing switch', { decision: 'active', opening: OPEN }],
    ['a missing opening', { decision: 'active', switched_on: true }],
    ['an unknown decision', { decision: 'paused', switched_on: true, opening: OPEN }],
    [
      'an opening of another form',
      { decision: 'active', switched_on: true, opening: { outcome: 'open' } },
    ],
  ])('rejects %s', (_label, value) => {
    expect(AiIntakeStateSchema.safeParse(value).success).toBe(false);
  });
});

describe('AiIntakeReadResponseSchema', () => {
  const STATE = { decision: 'active', switched_on: true, opening: OPEN };

  it('reads the state together with the server time of the request', () => {
    const response = { state: STATE, server_time: '2026-12-15T11:03:00.000Z' };
    expect(AiIntakeReadResponseSchema.parse(response)).toEqual(response);
  });

  it.each([
    ['a missing server time', { state: STATE }],
    ['a server time that is no instant', { state: STATE, server_time: '11:03' }],
    ['the state without its envelope', { ...STATE, server_time: '2026-12-15T11:03:00.000Z' }],
    [
      'a contradicting state',
      { state: { ...STATE, decision: 'closed' }, server_time: '2026-12-15T11:03:00.000Z' },
    ],
    ['an unknown field', { state: STATE, server_time: '2026-12-15T11:03:00.000Z', tenant_id: 'x' }],
  ])('rejects %s', (_label, value) => {
    expect(AiIntakeReadResponseSchema.safeParse(value).success).toBe(false);
  });
});
