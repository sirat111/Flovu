import { createHash, timingSafeEqual } from 'node:crypto';

// Betreiber-Schluessel (ADR 0025 Punkt 9, gehaertet Review AP-026 R1 C4; seit AP-027 B5 / ADR 0026
// Teilentscheidung 6 NUR noch fuer die ERSTE Einladung eines Tenants: `POST /invitations`, weil es dann
// noch keine Inhaber-Sitzung gibt). Der Schluessel kommt ausschliesslich aus der Umgebungsvariable
// `FLUVO_OPERATOR_KEY` und wird zeitkonstant ueber SHA-256-Hashes verglichen; der Klartext wird nie
// geloggt. Die Variable wird ERST beim Vergleich gelesen (nicht beim Bauen der App): fehlt sie, ist der
// Pfad schlicht geschlossen (401 wie bei falschem Schluessel).

export const OPERATOR_KEY_HEADER = 'x-operator-key';
export const OPERATOR_KEY_ENV = 'FLUVO_OPERATOR_KEY';
// Mindest-Entropie: ein zu kurzer Wert in der Umgebung zaehlt als „kein Schluessel" → fail-closed 401,
// auch wenn der Header ihn exakt trifft. So kann ein versehentlich schwacher Schluessel den Pfad nie
// oeffnen.
export const OPERATOR_KEY_MIN_LENGTH = 32;

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

// Zeitkonstanter Vergleich ueber die Hashes (gleiche Laenge, keine fruehe Abbruchstelle). Ein nicht
// gesetzter oder zu kurzer Schluessel oder ein mehrfach gesendeter Header zaehlt als „kein gueltiger
// Schluessel".
export function operatorKeyMatches(presented: string | readonly string[] | undefined): boolean {
  const expected = process.env[OPERATOR_KEY_ENV];
  if (expected === undefined || expected.length < OPERATOR_KEY_MIN_LENGTH) return false;
  if (typeof presented !== 'string' || presented.length === 0) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}
