import { describe, expect, it } from 'vitest';
import type { AiIntakeState } from '@fluvo/schemas';
import { aiIntakeText } from './ai-intake-text';

// Wie der Zustand der KI-Annahme heißt (FA-13, Q15): immer als Wort, die Zeit der Wiederöffnung in der Zeitzone des
// Restaurants. Uhr fest.

const TZ = 'Europe/Berlin';
// 11:00 in Berlin.
const NOW = Date.parse('2026-12-17T10:00:00.000Z');

const ACTIVE: AiIntakeState = {
  decision: 'active',
  switched_on: true,
  opening: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
};
const OFF: AiIntakeState = {
  decision: 'switched_off',
  switched_on: false,
  opening: { outcome: 'open', next_step: 'proceed', open_until: '22:00' },
};

function closed(reopensAt: string | null): AiIntakeState {
  return {
    decision: 'closed',
    switched_on: true,
    opening: {
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: reopensAt,
      timezone: TZ,
    },
  };
}

describe('aiIntakeText', () => {
  it('names an active intake with the closing time', () => {
    expect(aiIntakeText(ACTIVE, TZ, NOW)).toEqual({
      short: 'KI an',
      title: 'KI an',
      detail: 'Nimmt Anrufe an · geöffnet bis 22:00',
    });
  });

  it('names a switched-off intake, whatever the opening says', () => {
    expect(aiIntakeText(OFF, TZ, NOW)).toEqual({
      short: 'KI aus',
      title: 'KI aus',
      detail: 'Die KI nimmt keine Bestellungen an. Anrufe gehen ans Personal.',
    });
  });

  it('names a closed restaurant with the reopening in the restaurant time zone', () => {
    expect(aiIntakeText(closed('2026-12-17T16:00:00.000Z'), TZ, NOW)).toEqual({
      short: 'KI an · geschlossen',
      title: 'KI an, aber geschlossen',
      detail: 'Öffnet wieder heute um 17:00. Bis dahin gehen Anrufe ans Personal.',
    });
    expect(aiIntakeText(closed('2026-12-18T10:30:00.000Z'), TZ, NOW).detail).toBe(
      'Öffnet wieder morgen um 11:30. Bis dahin gehen Anrufe ans Personal.',
    );
  });

  it('says so when no opening is entered in the coming days', () => {
    expect(aiIntakeText(closed(null), TZ, NOW).detail).toBe(
      'In den nächsten 14 Tagen ist keine Öffnung eingetragen. Bis dahin gehen Anrufe ans Personal.',
    );
  });
});
