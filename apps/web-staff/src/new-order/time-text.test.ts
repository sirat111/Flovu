import { describe, expect, it } from 'vitest';
import {
  chosenMinutesOf,
  durationHint,
  orderTimeHint,
  preorderHint,
  requestedDayName,
  requestedText,
  shortDay,
  todayIn,
  whenOf,
} from './time-text';

// Texte zur Zeit (Prototyp annahme-bestellung, `preStatus`): Was der Server zu Datum und Uhrzeit sagt, nur in
// Wörtern, in der Zeitzone des Restaurants. Die Uhrzeit des Geräts entscheidet nichts. 2026-11-04 ist ein
// Mittwoch; 19:42 Ortszeit sind 18:42 UTC.

const TZ = 'Europe/Berlin';
const TODAY = '2026-11-04';
const SERVER_TIME = '2026-11-04T18:42:00.000Z';
const NOON_TUE = Date.parse('2026-11-03T11:00:00.000Z');

describe('days', () => {
  it('names a day short, without the zone moving it', () => {
    expect(shortDay('2026-11-04')).toBe('Mi 4.11.');
    expect(shortDay('2026-12-31')).toBe('Do 31.12.');
  });

  it('calls today and tomorrow by name', () => {
    expect(requestedDayName('2026-11-04', TODAY)).toBe('Heute, Mi 4.11.');
    expect(requestedDayName('2026-11-05', TODAY)).toBe('Morgen, Do 5.11.');
    expect(requestedDayName('2026-11-07', TODAY)).toBe('Sa 7.11.');
    expect(requestedDayName('', TODAY)).toBe('Kein Datum');
  });

  it('takes the calendar day of the restaurant, not the one of the device', () => {
    expect(todayIn(Date.parse('2026-11-04T23:30:00.000Z'), TZ)).toBe('2026-11-05');
    expect(todayIn(NOON_TUE, TZ)).toBe('2026-11-03');
  });
});

describe('the line under the fields', () => {
  const HOURS = [
    { open: '11:30', close: '14:00' },
    { open: '17:00', close: '22:00' },
  ];
  const of = (
    state: Parameters<typeof requestedText>[0]['state'],
    date = '2026-11-10',
    clock = '19:00',
  ) => requestedText({ state, date, clock, timezone: TZ });

  it('without a date asks for the date', () => {
    expect(of(null, '', '')).toEqual({
      tone: 'none',
      field: 'date',
      title: 'Datum wählen',
      text: '',
      block: 'Erst das Datum wählen.',
    });
  });

  it('with the answer still on its way says nothing wrong and does not block', () => {
    expect(of(null)).toEqual({
      tone: 'none',
      field: null,
      title: 'Wird geprüft …',
      text: '',
      block: null,
    });
  });

  it('without any answer (no connection) does not claim to check: the server decides when creating', () => {
    expect(
      requestedText({
        state: null,
        date: '2026-11-10',
        clock: '19:00',
        timezone: TZ,
        checking: false,
      }),
    ).toEqual({
      tone: 'none',
      field: null,
      title: 'Öffnungszeit gerade nicht prüfbar',
      text: '',
      block: null,
    });
  });

  it('with the answer on its way and no time still asks for the time', () => {
    expect(of(null, '2026-11-10', '')).toMatchObject({ block: 'Erst die Uhrzeit wählen.' });
  });

  it('names all windows and asks for the time', () => {
    expect(of({ state: 'time_missing', hours: HOURS }, '2026-11-10', '')).toEqual({
      tone: 'none',
      field: null,
      title: 'Geöffnet von 11:30 bis 14:00, 17:00 bis 22:00',
      text: 'Uhrzeit wählen.',
      block: 'Erst die Uhrzeit wählen.',
    });
  });

  it('names the window that carries the time', () => {
    expect(
      of({
        state: 'ok',
        window: { open: '17:00', close: '01:00' },
        due_at: '2026-11-10T18:00:00.000Z',
        business_date: '2026-11-10',
      }),
    ).toEqual({
      tone: 'ok',
      field: null,
      title: 'Geöffnet von 17:00 bis 01:00',
      text: '',
      block: null,
    });
  });

  it('says closed at that time and names the hours', () => {
    expect(of({ state: 'closed', hours: HOURS }, '2026-11-10', '15:00')).toEqual({
      tone: 'bad',
      field: 'time',
      title: 'Um 15:00 geschlossen',
      text: 'Geöffnet von 11:30 bis 14:00, 17:00 bis 22:00.',
      block: 'Um 15:00 geschlossen. Geöffnet von 11:30 bis 14:00, 17:00 bis 22:00.',
    });
  });

  it.each([
    ['ruhetag', 'Ruhetag'],
    ['urlaub', 'Urlaub'],
    ['feiertag', 'Feiertag'],
  ] as const)('names the rest day %s', (reason, word) => {
    expect(of({ state: 'rest_day', reason }, '2026-11-09', '19:00')).toEqual({
      tone: 'bad',
      field: 'date',
      title: `Mo 9.11.: ${word}`,
      text: 'Anderen Tag wählen.',
      block: `Mo 9.11.: ${word}. Anderen Tag wählen.`,
    });
  });

  it('says a day is over and names today of the server', () => {
    expect(
      of({ state: 'past', field: 'date', server_time: SERVER_TIME }, '2026-11-03', '19:00'),
    ).toEqual({
      tone: 'bad',
      field: 'date',
      title: 'Di 3.11. ist schon vorbei',
      text: 'Heute ist Mi 4.11.',
      block: 'Di 3.11. ist schon vorbei.',
    });
  });

  it('says a time is over and names the clock of the server in the zone of the restaurant', () => {
    expect(
      of({ state: 'past', field: 'time', server_time: SERVER_TIME }, '2026-11-04', '19:00'),
    ).toEqual({
      tone: 'bad',
      field: 'time',
      title: '19:00 ist schon vorbei',
      text: 'Jetzt ist es 19:42.',
      block: '19:00 ist schon vorbei.',
    });
  });
});

describe('the time under the sum', () => {
  it('names a duration in the words of the order type', () => {
    expect(durationHint('delivery', 30)).toBe('Lieferzeit 30 Min');
    expect(durationHint('pickup', 20)).toBe('Abholung in 20 Min');
    expect(durationHint('takeaway', 60)).toBe('Fertig in 1 Std');
  });

  it('names a pre-order with its day, or says the time is missing', () => {
    expect(preorderHint('2026-11-05', '19:00', TODAY)).toBe(
      'Vorbestellung: Morgen, Do 5.11. · 19:00',
    );
    expect(preorderHint(TODAY, '', TODAY)).toBe('Vorbestellung: Heute, Mi 4.11. · Uhrzeit fehlt');
  });

  describe('of an existing order, read only', () => {
    const NOW_MS = Date.parse(SERVER_TIME);

    it('names the promised duration, not a zone', () => {
      const order = { is_preorder: false, confirmed_minutes: 45, due_at: SERVER_TIME };
      expect(orderTimeHint(order, 'delivery', TZ, NOW_MS)).toBe('Lieferzeit 45 Min');
    });

    it('follows a changed order type in its words, the promised value stays', () => {
      const order = { is_preorder: false, confirmed_minutes: 30, due_at: SERVER_TIME };
      expect(orderTimeHint(order, 'pickup', TZ, NOW_MS)).toBe('Abholung in 30 Min');
    });

    it('names the day and clock of a pre-order in the zone of the restaurant', () => {
      const order = {
        is_preorder: true,
        confirmed_minutes: null,
        due_at: '2026-11-05T18:00:00.000Z',
      };
      expect(orderTimeHint(order, 'pickup', TZ, NOW_MS)).toBe(
        'Vorbestellung: Morgen, Do 5.11. · 19:00',
      );
    });

    it('names nothing without a time', () => {
      const order = { is_preorder: false, confirmed_minutes: null, due_at: null };
      expect(orderTimeHint(order, 'delivery', TZ, NOW_MS)).toBeNull();
    });
  });
});

describe('what counts in the draft', () => {
  const TIME = { when: null, minutes: null, date: '', clock: '' } as const;

  it('takes the duration without a choice, a closed restaurant takes the pre-order', () => {
    expect(whenOf(TIME, false)).toBe('minutes');
    expect(whenOf(TIME, true)).toBe('preorder');
    expect(whenOf({ ...TIME, when: 'minutes' }, true)).toBe('minutes');
    expect(whenOf({ ...TIME, when: 'preorder' }, false)).toBe('preorder');
  });

  it('shows the own choice, else the value of the server', () => {
    expect(chosenMinutesOf(TIME, 30)).toBe(30);
    expect(chosenMinutesOf({ ...TIME, minutes: 45 }, 30)).toBe(45);
    expect(chosenMinutesOf(TIME, null)).toBeNull();
  });
});
