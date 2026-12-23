import { mayGivePersonExceptions, type Cents, type PersonException } from '@fluvo/schemas';
import { useInOperatorAccess, WRITE_LOCK_REASON } from '../operator/write-lock';
import { formatCents } from '../orders/format';
import type { AddressGapField } from './order-draft';

// Ausnahmen, die der Server nur einer Person des Restaurants erlaubt (Gesamtpreis von Hand, unter dem Mindestbestellwert,
// ohne Straße oder Hausnummer). Welche es sind und wer sie geben darf, steht im Schema-Paket; der Server prüft dieselbe
// Regel. Im Betreiber-Zugriff (ADR 0075) sind sie gesperrt, unabhängig von seinen Befugnissen.

export function usePersonExceptionsAllowed(): boolean {
  return !useInOperatorAccess() || mayGivePersonExceptions('operator');
}

// Vollständig je Ausnahme: Kommt am Server eine dazu, fehlt hier der Text und der Typ meldet es.
const EXCEPTION_WORDS: Readonly<Record<PersonException, string>> = {
  open_street: 'ohne Straße',
  open_house_number: 'ohne Hausnummer',
  waived_minimum: 'unter dem Mindestbestellwert',
  manual_total: 'mit geändertem Gesamtpreis',
};

const GAP_EXCEPTION: Readonly<Record<AddressGapField, PersonException>> = {
  street: 'open_street',
  houseNumber: 'open_house_number',
};

const LOCKED = WRITE_LOCK_REASON.replace(/\.$/, '');

function lockedText(words: string, next: string): string {
  return `${LOCKED}: ${words} anlegen. ${next}`;
}

// Leere Adressfelder; beide zusammen in einem Satz.
export function openAddressLockText(gaps: readonly AddressGapField[]): string {
  const [first] = gaps;
  const words =
    gaps.length > 1 || first === undefined
      ? 'ohne Straße und Hausnummer'
      : EXCEPTION_WORDS[GAP_EXCEPTION[first]];
  return lockedText(words, 'Bitte ausfüllen.');
}

// Unter dem Mindestbestellwert; der Betrag nur in der sichtbaren Fassung, nie in der Ansage.
export function minimumLockText(minimumCents: Cents | null): string {
  const words = EXCEPTION_WORDS.waived_minimum;
  return lockedText(
    minimumCents === null ? words : `${words} von ${formatCents(minimumCents)}`,
    'Artikel ergänzen.',
  );
}

// Letzte Schranke vor dem Senden: Die fertige Anfrage enthielte noch eine Ausnahme.
export function exceptionsLockText(exceptions: readonly PersonException[]): string {
  return `${LOCKED}: ${exceptions.map((one) => EXCEPTION_WORDS[one]).join(', ')} anlegen.`;
}
