import { MAX_OFFER_HOLIDAY_LABEL_LENGTH } from '@fluvo/schemas';
import type { HolidayConflictCode } from '../api/owner-offers';

// Texte des Abschnitts „Feiertage“ auf der Seite „Angebote“ (Prototyp inhaber-angebote, ADR 0065, Variante B). Ob ein
// Datum vergangen oder zu fern ist, sagt der Server; hier stehen nur seine Antworten in Alltagssprache.

export const HOLIDAY_KEYS = {
  date: 'holiday-date',
  label: 'holiday-label',
  add: 'holiday-add',
  notice: 'holiday-notice',
} as const;

export const holidayRemoveKey = (id: string) => `holiday-remove-${id}`;
export const holidayYesKey = (id: string) => `holiday-yes-${id}`;

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

// Kalenderdatum `YYYY-MM-DD` als „Fr 25.12.2026“, in keiner Zeitzone verrutscht. Der Wochentag hilft beim Prüfen.
export function holidayDateText(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  const [, year, month, day] = match;
  return DATE_FORMAT.format(
    new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))),
  ).replace('.,', '');
}

const SPOKEN_FORMAT = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

// Für Vorlesetexte und Ansagen mit ausgeschriebenem Wochentag: „Freitag, 25.12.2026“.
export function holidayDateSpoken(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) return date;
  const [, year, month, day] = match;
  return SPOKEN_FORMAT.format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))));
}

// Zugeschnitten wie auf dem Server; leer heißt ohne Bezeichnung.
export function cleanLabel(label: string): string | null {
  const clean = label.trim().replace(/\s+/g, ' ');
  return clean === '' ? null : clean;
}

export const HOLIDAYS_RULE =
  'An diesen Tagen gelten zusätzlich die Angebote mit „Feiertag“. Es zählt der Tag, an dem das Essen rausgeht.';
export const CLOSED_ELSEWHERE =
  'Geschlossen an einem Feiertag? Das trägst du unter Öffnungszeiten ein.';
export const NO_HOLIDAYS = 'Noch kein Feiertag eingetragen.';
export const LABEL_HINT = `Höchstens ${MAX_OFFER_HOLIDAY_LABEL_LENGTH} Zeichen, zum Beispiel Ostermontag.`;
export const DATE_MISSING = 'Bitte ein vollständiges Datum wählen.';
export const SENDING_WHY = 'Der Feiertag wird gerade gespeichert.';
export const ADDING = 'Wird eingetragen…';
export const REMOVING = 'Wird entfernt…';
export const HOLIDAY_CHIP_HINT =
  'Feiertag: zusätzlich an den eingetragenen Feiertagen. Ein Feiertag schaltet keinen Wochentag ab.';

export const CONFLICT_TEXT: Readonly<Record<HolidayConflictCode, string>> = {
  holiday_exists: 'Dieser Tag ist schon als Feiertag eingetragen.',
  date_in_past: 'Dieser Tag ist schon vorbei. Bitte ein kommendes Datum wählen.',
  date_too_far: 'So weit voraus geht es nicht: höchstens zwei Jahre.',
};

export const UNCLEAR_ADD =
  'Keine sichere Antwort vom Server. Noch einmal „Feiertag eintragen“ ist gefahrlos.';
export const NOT_LISTED =
  'Der Server hat den Feiertag gemeldet, in der Liste steht er aber nicht. Bitte noch einmal eintragen.';
export const KEY_REUSED =
  'Diese Anfrage wurde schon mit anderem Inhalt gesendet — bitte noch einmal eintragen.';
export const STILL_RUNNING = 'Der Server arbeitet noch daran. Bitte gleich noch einmal eintragen.';
export const NOT_ACCEPTED =
  'Diese Angaben lassen sich so nicht speichern. Bitte Datum und Bezeichnung prüfen.';
export const OWNER_ONLY = 'Das darf nur der Inhaber.';

export const tooMany = (seconds: number, action: string) =>
  `Gerade zu viele Änderungen. In ${seconds} Sekunden noch einmal ${action}.`;
export const addedText = (date: string) =>
  `Feiertag ${holidayDateSpoken(date)} eingetragen. Angebote mit „Feiertag“ gelten an diesem Tag zusätzlich.`;
export const removedText = (date: string) => `Feiertag ${holidayDateSpoken(date)} entfernt.`;
export const removedNotReloadedText = (date: string) =>
  `Feiertag ${holidayDateSpoken(date)} entfernt. Die Liste ließ sich nicht neu laden; sie zeigt noch den alten Stand.`;
export const stillListedText = (date: string) =>
  `Keine sichere Antwort vom Server. Der Feiertag ${holidayDateSpoken(date)} steht noch in der Liste.`;
