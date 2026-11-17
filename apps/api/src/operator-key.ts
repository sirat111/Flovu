import { createHash, timingSafeEqual } from 'node:crypto';

// Betreiber-Schluessel (ADR 0026): nur fuer `POST /invitations`, weil es vor der ersten Einladung
// keine Inhaber-Sitzung gibt. Die Variable wird erst beim Vergleich gelesen: fehlt sie, ist der Pfad
// geschlossen (401 wie bei falschem Schluessel).

export const OPERATOR_KEY_HEADER = 'x-operator-key';
export const OPERATOR_KEY_ENV = 'FLOVU_OPERATOR_KEY';
// Ein zu kurzer Wert in der Umgebung zaehlt als „kein Schluessel", damit ein versehentlich schwacher
// Schluessel den Pfad nie oeffnet.
export const OPERATOR_KEY_MIN_LENGTH = 32;

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

// Vergleich ueber Hashes: gleiche Laenge fuer `timingSafeEqual`, damit Laufzeit weder Laenge noch
// Praefix des Schluessels verraet. Ein mehrfach gesendeter Header zaehlt als ungueltig.
export function operatorKeyMatches(presented: string | readonly string[] | undefined): boolean {
  const expected = process.env[OPERATOR_KEY_ENV];
  if (expected === undefined || expected.length < OPERATOR_KEY_MIN_LENGTH) return false;
  if (typeof presented !== 'string' || presented.length === 0) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}
