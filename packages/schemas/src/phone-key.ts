// Der eine Suchschluessel einer Rufnummer (ADR 0066 Abschnitt 2): Kundeneintrag, Kundendaten der Bestellung und
// spaeter Suche und Loeschung bilden ihn mit derselben Regel, sonst faenden „030 …" und „+49 30 …" nicht zusammen.
// Kein echtes E.164 (das braeuchte eine Bibliothek, Q70): nur Ziffern, und die Inlandsform bekommt die Landesvorwahl
// des Restaurants. Migration 0045 zieht Altzeilen mit derselben Regel in SQL nach; aendert sich die Regel hier, muss
// eine neue Migration den Bestand nachziehen.

// Kein Restaurant kennt bisher sein Land; bis dahin gilt Deutschland.
export const DEFAULT_COUNTRY_CALLING_CODE = '49';

// Obergrenze der Ziffern eines Schluessels: E.164 erlaubt 15 Ziffern samt Landesvorwahl, dazu Raum fuer eine
// Durchwahl. Was laenger ist, ist keine waehlbare Rufnummer; es bekommt keinen Schluessel, wird also nie gemerkt, und
// die Bestellung laeuft normal weiter. Dieselbe Grenze pruefen die Spalten (Migration 0045).
export const MAX_PHONE_KEY_DIGITS = 20;

const COUNTRY_CALLING_CODE = /^[1-9][0-9]{0,2}$/;
// Die Verkehrsausscheidungsziffer in Klammern nach der Landesvorwahl („+49 (0)30 …", „0049 (0)30 …") gehoert nicht zur
// Nummer; steht sie vorn („(0)30 …"), ist sie dagegen die fuehrende Null der Inlandsform. Darum faellt sie nur hinter
// einer Ziffer oder dem Plus weg.
const TRUNK_ZERO_AFTER_PREFIX = /([0-9+][^0-9]*)\(\s*0\s*\)/g;

export function phoneKeyOf(
  raw: string,
  countryCallingCode: string = DEFAULT_COUNTRY_CALLING_CODE,
): string | null {
  // Eine falsche Vorwahl ist ein Programmierfehler, keine Eingabe: laut statt still ein falscher Schluessel.
  if (!COUNTRY_CALLING_CODE.test(countryCallingCode)) {
    throw new Error('phoneKeyOf: invalid country calling code');
  }
  const trimmed = raw.trim();
  const international = trimmed.startsWith('+');
  const digits = trimmed.replace(TRUNK_ZERO_AFTER_PREFIX, '$1').replace(/[^0-9]/g, '');
  let key: string;
  if (international) key = digits;
  else if (digits.startsWith('00')) key = digits.slice(2);
  else if (digits.startsWith('0')) {
    const national = digits.slice(1);
    key = national === '' ? '' : `${countryCallingCode}${national}`;
  } else key = digits;
  return key === '' || key.length > MAX_PHONE_KEY_DIGITS ? null : key;
}
