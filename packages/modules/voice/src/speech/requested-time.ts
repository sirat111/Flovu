import type { RequestedTime, SavedOrderQuoteCheck } from '@fluvo/schemas';
import { clock, fitting } from './format.js';

// Tag und Uhrzeit einer Vorbestellung zum Vorlesen, und die Rueckfragen dazu. Das Datum ist schon der Kalendertag des
// Restaurants; hier wird nichts gerechnet.

// „dem zweiten Januar“: ausgeschrieben, denn „2.“ laese die KI als Satzende.
const DAYS_OF_MONTH = [
  'ersten',
  'zweiten',
  'dritten',
  'vierten',
  'fünften',
  'sechsten',
  'siebten',
  'achten',
  'neunten',
  'zehnten',
  'elften',
  'zwölften',
  'dreizehnten',
  'vierzehnten',
  'fünfzehnten',
  'sechzehnten',
  'siebzehnten',
  'achtzehnten',
  'neunzehnten',
  'zwanzigsten',
  'einundzwanzigsten',
  'zweiundzwanzigsten',
  'dreiundzwanzigsten',
  'vierundzwanzigsten',
  'fünfundzwanzigsten',
  'sechsundzwanzigsten',
  'siebenundzwanzigsten',
  'achtundzwanzigsten',
  'neunundzwanzigsten',
  'dreißigsten',
  'einunddreißigsten',
] as const;

// „am Freitag, dem zweiten Januar“. Als UTC gelesen, damit keine Zeitzone den Tag verschiebt.
export function spokenDate(date: string): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...options }).format(at);
  const day = DAYS_OF_MONTH[at.getUTCDate() - 1];
  if (day === undefined) throw new Error('spokenDate: Datum unlesbar');
  return `am ${part({ weekday: 'long' })}, dem ${day} ${part({ month: 'long' })}`;
}

// „am Freitag, dem zweiten Januar, um 19:00 Uhr“.
export function spokenMoment({ date, time }: RequestedTime): string {
  return `${spokenDate(date)}, um ${clock(time)} Uhr`;
}

type TimeQuestion = Extract<SavedOrderQuoteCheck, { readonly next_step: 'ask_time' }>;

// Offen gefragt, nie mit Ja oder Nein: Auf ein blosses „Ja“ kaeme dieselbe Rueckfrage noch einmal.
const ANOTHER_DAY = 'Welcher Tag passt Ihnen stattdessen?';
const ANOTHER_TIME = 'Welche Uhrzeit passt Ihnen?';

export function speakTimeQuestion(result: TimeQuestion): string {
  switch (result.outcome) {
    case 'day_missing':
      return 'An welchem Tag möchten Sie die Bestellung?';
    case 'time_missing':
      return 'Um welche Uhrzeit möchten Sie die Bestellung?';
    case 'time_past':
      return `Diese Uhrzeit ist heute schon vorbei. ${ANOTHER_TIME}`;
    case 'time_too_soon':
      return 'So kurzfristig geht das nicht als Vorbestellung. Möchten Sie die Bestellung so schnell wie möglich oder zu einer späteren Uhrzeit?';
    case 'rest_day':
      return `${atStart(spokenDate(result.date))}, haben wir ${CLOSED_FOR[result.reason]}. ${ANOTHER_DAY}`;
    case 'closed_at_time': {
      const hours = result.hours.map(
        ({ open, close }) => `von ${clock(open)} bis ${clock(close)} Uhr`,
      );
      return fitting(
        `${atStart(spokenDate(result.date))}, haben wir ${hours.join(' und ')} geöffnet. ${ANOTHER_TIME}`,
        `Zu dieser Uhrzeit haben wir geschlossen. ${ANOTHER_TIME}`,
      );
    }
  }
}

const CLOSED_FOR = {
  ruhetag: 'Ruhetag',
  urlaub: 'Urlaub',
  feiertag: 'wegen des Feiertags geschlossen',
} as const;

const atStart = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
