import { z } from 'zod';

// Der eine Suchschluessel einer Rufnummer (ADR 0066 Abschnitt 2): Kundeneintrag, Kundendaten der Bestellung und
// spaeter Suche und Loeschung bilden ihn mit derselben Regel, sonst faenden „030 …" und „+49 30 …" nicht zusammen.
// Kein echtes E.164 (das braeuchte eine Bibliothek, Q70): nur Ziffern, und die Inlandsform bekommt die Landesvorwahl
// des Restaurants. Migration 0045 zieht Altzeilen mit derselben Regel in SQL nach. Seit E16 (ADR 0066 Nachtrag
// 2026-12-11) bekommt eine Nummer ohne 0 und ohne + auch die Ortsvorwahl des Restaurants; den Bestand zieht das Setzen
// der Vorwahl nach (`setTenantAreaCode`), denn erst dann ist sie bekannt. Aendert sich die Regel hier, muss der Bestand
// wieder nachgezogen werden.

// Kein Restaurant kennt bisher sein Land; bis dahin gilt Deutschland.
export const DEFAULT_COUNTRY_CALLING_CODE = '49';

// Obergrenze der Ziffern eines Schluessels: E.164 erlaubt 15 Ziffern samt Landesvorwahl, dazu Raum fuer eine
// Durchwahl. Was laenger ist, ist keine waehlbare Rufnummer; es bekommt keinen Schluessel, wird also nie gemerkt, und
// die Bestellung laeuft normal weiter. Dieselbe Grenze pruefen die Spalten (Migration 0045).
export const MAX_PHONE_KEY_DIGITS = 20;

const COUNTRY_CALLING_CODE = /^[1-9][0-9]{0,2}$/;

// Deutsche Ortsvorwahl ohne die fuehrende Null: 2 bis 5 Ziffern, beginnend mit 2 bis 9. Eine 1 vorn waere eine
// Mobilfunk- oder Sondervorwahl; mit ihr ergaenzt, faende die Suche einen fremden Anschluss. Dieselbe Regel prueft die
// Spalte `tenants.area_code` (Migration 0061).
export const AreaCodeSchema = z.string().regex(/^[2-9][0-9]{1,4}$/);
export type AreaCode = z.infer<typeof AreaCodeSchema>;

// Wie ein Restaurant Rufnummern schluesselt. Ohne Ortsvorwahl bleibt eine Nummer ohne 0 und ohne + ihre Ziffern.
export interface PhoneKeyRule {
  readonly countryCallingCode?: string;
  readonly areaCode?: string | null;
}
// Die Verkehrsausscheidungsziffer in Klammern nach der Landesvorwahl („+49 (0)30 …", „0049 (0)30 …") gehoert nicht zur
// Nummer; steht sie vorn („(0)30 …"), ist sie dagegen die fuehrende Null der Inlandsform. Darum faellt sie nur hinter
// einer Ziffer oder dem Plus weg.
const TRUNK_ZERO_AFTER_PREFIX = /([0-9+][^0-9]*)\(\s*0\s*\)/g;

export function phoneKeyOf(raw: string, rule: PhoneKeyRule = {}): string | null {
  const countryCallingCode = rule.countryCallingCode ?? DEFAULT_COUNTRY_CALLING_CODE;
  const areaCode = rule.areaCode ?? null;
  // Eine falsche Vorwahl ist ein Programmierfehler, keine Eingabe: laut statt still ein falscher Schluessel.
  if (!COUNTRY_CALLING_CODE.test(countryCallingCode)) {
    throw new Error('phoneKeyOf: invalid country calling code');
  }
  if (areaCode !== null && !AreaCodeSchema.safeParse(areaCode).success) {
    throw new Error('phoneKeyOf: invalid area code');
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
  } else {
    // Ortsnummer ohne Vorwahl. Wuerde sie mit Vorwahl zu lang, behaelt sie ihre Ziffern: Merken und Suchen bilden so
    // trotzdem denselben Schluessel, und eine solche Nummer ist ohnehin keine waehlbare Ortsnummer.
    const local =
      areaCode === null || digits === '' ? digits : `${countryCallingCode}${areaCode}${digits}`;
    key = local.length > MAX_PHONE_KEY_DIGITS ? digits : local;
  }
  return key === '' || key.length > MAX_PHONE_KEY_DIGITS ? null : key;
}
