import type { BusinessDayClosingResponse } from '@fluvo/schemas';
import type { CloseDayResult, ReopenDayResult } from '../api/owner-closing';

// Was die Seite Tagesabschluss nach Abschließen und Wieder-Öffnen meldet. Reine Funktionen.

export interface Notice {
  readonly tone: 'error' | 'info';
  readonly title: string;
  readonly detail?: string;
}

const FORBIDDEN: Notice = { tone: 'error', title: 'Das darfst du nicht. Nichts wurde geändert.' };
const REJECTED: Notice = {
  tone: 'error',
  title: 'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
};

export function openWord(count: number): string {
  return count === 1 ? 'Noch 1 Bestellung offen' : `Noch ${count} Bestellungen offen`;
}

export function closeNoticeOf(result: CloseDayResult, dayLabel: string): Notice | null {
  switch (result.status) {
    case 'closed':
      return result.changed
        ? null
        : { tone: 'info', title: `${dayLabel} war schon abgeschlossen.` };
    case 'not_closable':
      return {
        tone: 'error',
        title: `${openWord(result.openCount)}. Erst beenden, dann abschließen.`,
      };
    case 'forbidden':
      return FORBIDDEN;
    case 'rejected':
      return REJECTED;
    case 'unclear':
      return {
        tone: 'error',
        title: 'Unklar, ob der Tag abgeschlossen ist. Der Stand wird neu geladen.',
      };
    case 'session_expired':
      return null;
  }
}

// Ob der Tag nach dem Befehl offen ist, laut neu geladenem Stand; `null`: nicht geladen oder schon der nächste Tag.
export function dayOpenIn(
  loaded: BusinessDayClosingResponse | null,
  businessDate: string,
): boolean | null {
  return loaded === null || loaded.business_date !== businessDate ? null : loaded.closed === null;
}

// Der neu geladene Stand geht der Antwort auf den Befehl vor: „Wieder geöffnet“ steht nie über einem geschlossenen Tag.
export function reopenNoticeOf(
  result: ReopenDayResult,
  dayLabel: string,
  loadedOpen: boolean | null,
): Notice | null {
  const reopened: Notice = {
    tone: 'info',
    title: `${dayLabel} ist wieder geöffnet.`,
    detail: 'Schließ den Tag später noch einmal ab.',
  };
  switch (result.status) {
    case 'reopened':
      return (loadedOpen ?? result.dayOpen)
        ? reopened
        : { tone: 'info', title: `${dayLabel} ist inzwischen wieder abgeschlossen.` };
    case 'unclear':
      return loadedOpen === true
        ? reopened
        : {
            tone: 'error',
            title: 'Unklar, ob das Öffnen angekommen ist.',
            detail: 'Steht der Tag noch als abgeschlossen da, bitte erneut versuchen.',
          };
    case 'day_over':
      return { tone: 'error', title: 'Der Geschäftstag ist vorbei. Er bleibt abgeschlossen.' };
    case 'forbidden':
      return FORBIDDEN;
    case 'rejected':
      return REJECTED;
    case 'session_expired':
      return null;
  }
}
