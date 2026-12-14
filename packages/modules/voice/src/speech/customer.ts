import type { KnownCustomerCheck } from '@fluvo/schemas';
import { fitting } from './format.js';

// Ein Datum im Namen der Strasse („Straße des 17. Juni“): die einzige Zahl, die keine Hausnummer sein kann.
const DATE_IN_STREET =
  /\b[0-9]{1,2}\. ?(Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)\b/giu;

// Das Feld „Strasse“ ist frei; steht eine Zahl darin, koennte es die Hausnummer sein, und es gibt keine Strasse, die sich
// nennen laesst. Im Zweifel sagt die KI weniger.
export function rememberedStreetOf(street: string): string | undefined {
  return /\p{N}/u.test(street.replace(DATE_IN_STREET, '')) ? undefined : street;
}

const SAME_ADDRESS = 'Soll es an dieselbe Adresse gehen wie beim letzten Mal?';

// Zur gemerkten Adresse nur die Strasse (E25): Wer mit einer fremden oder gefaelschten Nummer anruft, erfaehrt so weder
// Hausnummer noch Ort noch Namen. „an die Adresse …“ statt „in die …“: Die Form traegt jeden Strassennamen, auch
// „Am Markt“. Sonst gibt es nichts zu sagen; die KI fragt wie immer nach der Adresse.
export function speakCustomerCheck(result: KnownCustomerCheck): string {
  if (result.outcome !== 'found') return '';
  const street = rememberedStreetOf(result.street);
  if (street === undefined) return SAME_ADDRESS;
  return fitting(`Soll es wieder an die Adresse ${street} gehen?`, SAME_ADDRESS);
}
