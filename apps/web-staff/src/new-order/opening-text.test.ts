import { describe, expect, it } from 'vitest';
import {
  closedBlockText,
  closedDetailText,
  nextOpeningKnown,
  recheckDelayMs,
} from './opening-text';

// Texte zur Öffnungszeit, in der Zeitzone des Restaurants, die Uhr hereingereicht. Der Zeitpunkt kommt vom
// Server (`reopens_at`); die Seite rechnet nichts aus, sie nennt ihn nur.

const BERLIN = 'Europe/Berlin';
// Dienstag 2026-11-03, 11:00 Ortszeit (UTC+1).
const NOW = Date.parse('2026-11-03T10:00:00.000Z');

describe('closedDetailText — the sentence of the note at the top', () => {
  it('says today with the time in the timezone of the restaurant', () => {
    expect(closedDetailText('2026-11-03T16:00:00.000Z', BERLIN, NOW)).toBe(
      'Das Restaurant öffnet heute um 17:00. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('says tomorrow for the next calendar day', () => {
    expect(closedDetailText('2026-11-04T10:00:00.000Z', BERLIN, NOW)).toBe(
      'Das Restaurant öffnet morgen um 11:00. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('names weekday and date from the day after tomorrow on', () => {
    expect(closedDetailText('2026-11-05T10:00:00.000Z', BERLIN, NOW)).toBe(
      'Das Restaurant öffnet am Do., 05.11. um 11:00. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('counts calendar days of the restaurant, not hours and not the day in UTC', () => {
    // 2026-11-03 23:30 Ortszeit; 00:30 Ortszeit ist eine Stunde spaeter, aber morgen — in UTC noch heute.
    const lateEvening = Date.parse('2026-11-03T22:30:00.000Z');
    expect(closedDetailText('2026-11-03T23:30:00.000Z', BERLIN, lateEvening)).toBe(
      'Das Restaurant öffnet morgen um 00:30. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('counts a day with the change of daylight saving time as one day', () => {
    // Samstag 2026-10-24 12:00 Ortszeit; Montag ist uebermorgen, obwohl der Sonntag 25 Stunden hat.
    const saturday = Date.parse('2026-10-24T10:00:00.000Z');
    expect(closedDetailText('2026-10-25T23:00:00.000Z', BERLIN, saturday)).toBe(
      'Das Restaurant öffnet am Mo., 26.10. um 00:00. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('reads day and time in another timezone', () => {
    // New York (UTC-5): 2026-11-03 05:00 Ortszeit, geoeffnet ab 17:00 Ortszeit desselben Tages.
    expect(closedDetailText('2026-11-03T22:00:00.000Z', 'America/New_York', NOW)).toBe(
      'Das Restaurant öffnet heute um 17:00. Bis dahin geht nur eine Vorbestellung.',
    );
  });

  it('never guesses when no opening is known', () => {
    expect(closedDetailText(null, BERLIN, NOW)).toBe(
      'Das Restaurant hat gerade geschlossen. In den nächsten 14 Tagen ist keine Öffnung eingetragen. Es geht nur eine Vorbestellung.',
    );
  });
});

describe('closedBlockText — the reason at the button', () => {
  it('says closed and when it opens', () => {
    expect(closedBlockText('2026-11-03T16:00:00.000Z', BERLIN, NOW)).toBe(
      'Geschlossen: das Restaurant öffnet heute um 17:00.',
    );
    expect(closedBlockText('2026-11-04T10:00:00.000Z', BERLIN, NOW)).toBe(
      'Geschlossen: das Restaurant öffnet morgen um 11:00.',
    );
    expect(closedBlockText('2026-11-05T10:00:00.000Z', BERLIN, NOW)).toBe(
      'Geschlossen: das Restaurant öffnet am Do., 05.11. um 11:00.',
    );
  });

  it('says closed without a time when no opening is known', () => {
    expect(closedBlockText(null, BERLIN, NOW)).toBe(
      'Geschlossen: in den nächsten 14 Tagen keine Öffnung eingetragen.',
    );
  });
});

describe('recheckDelayMs — when to ask the server again', () => {
  const MINUTE = 60_000;

  it('asks right after the opening, shortly after the moment itself', () => {
    expect(recheckDelayMs(new Date(NOW + 10 * MINUTE).toISOString(), NOW)).toBe(
      10 * MINUTE + 1_000,
    );
  });

  it('asks again at the latest after 15 minutes: hours can change, today becomes tomorrow', () => {
    expect(recheckDelayMs(new Date(NOW + 300 * MINUTE).toISOString(), NOW)).toBe(15 * MINUTE);
    expect(recheckDelayMs(null, NOW)).toBe(15 * MINUTE);
  });

  it('never asks in a tight loop when the clock of the device runs ahead of the server', () => {
    expect(recheckDelayMs(new Date(NOW - 10 * MINUTE).toISOString(), NOW)).toBe(5_000);
  });
});

describe('nextOpeningKnown — what stands while nothing new is known', () => {
  const closed = (reopens_at: string | null) => ({
    kind: 'ready' as const,
    preview: {
      quote: {
        open: false as const,
        reopens_at,
        order_type: 'takeaway' as const,
        goods: { ok: false as const, error: 'not_found' as const, item_index: 0 },
        charge: null,
      },
      verdict: { ok: false as const, error: 'closed' as const },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: true as const, groups: [] },
      time: {
        now: { open: false as const, reopens_at },
        raster_minutes: [],
        preselected_minutes: null,
        requested: null,
      },
      manual_total: null,
    },
  });
  const open = {
    kind: 'ready' as const,
    preview: {
      quote: {
        open: true as const,
        order_type: 'takeaway' as const,
        goods: { ok: false as const, error: 'not_found' as const, item_index: 0 },
        charge: null,
      },
      verdict: { ok: false as const, error: 'not_found' as const },
      contact_name_expected: false,
      combo_suggestions: [],
      chosen_combos: { ok: true as const, groups: [] },
      time: {
        now: { open: true as const },
        raster_minutes: [],
        preselected_minutes: null,
        requested: null,
      },
      manual_total: null,
    },
  };
  const AT = '2026-11-03T16:00:00.000Z';

  it('measures now, not the requested time: a closed pre-order time on an open restaurant says nothing', () => {
    const preorderClosed = {
      ...closed(AT),
      preview: { ...closed(AT).preview, time: open.preview.time },
    };
    expect(nextOpeningKnown({ reopensAt: AT }, preorderClosed)).toBeNull();
  });

  it('takes closed and the opening from an answer', () => {
    expect(nextOpeningKnown(null, closed(AT))).toEqual({ reopensAt: AT });
    expect(nextOpeningKnown(null, closed(null))).toEqual({ reopensAt: null });
  });

  it('keeps the same object for the same answer: nothing changes', () => {
    const known = { reopensAt: AT };
    expect(nextOpeningKnown(known, closed(AT))).toBe(known);
  });

  it('follows a changed opening', () => {
    expect(nextOpeningKnown({ reopensAt: AT }, closed(null))).toEqual({ reopensAt: null });
  });

  it('forgets closed with an open answer', () => {
    expect(nextOpeningKnown({ reopensAt: AT }, open)).toBeNull();
  });

  it('keeps standing while recalculating or briefly slowed down', () => {
    const known = { reopensAt: AT };
    expect(nextOpeningKnown(known, { kind: 'pending' })).toBe(known);
    expect(nextOpeningKnown(known, { kind: 'rate_limited' })).toBe(known);
    expect(nextOpeningKnown(null, { kind: 'pending' })).toBeNull();
  });

  it('knows nothing without an answer: offline, empty, failed, rejected or signed out', () => {
    const known = { reopensAt: AT };
    expect(nextOpeningKnown(known, { kind: 'offline' })).toBeNull();
    expect(nextOpeningKnown(known, { kind: 'empty' })).toBeNull();
    expect(nextOpeningKnown(known, { kind: 'failed', failure: 'error' })).toBeNull();
    expect(nextOpeningKnown(known, { kind: 'invalid' })).toBeNull();
    expect(nextOpeningKnown(known, { kind: 'expired' })).toBeNull();
  });
});
