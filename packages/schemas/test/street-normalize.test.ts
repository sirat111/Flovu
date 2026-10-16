import { describe, expect, it } from 'vitest';
// AP-034, Schritt 2: EINE gemeinsame, reine Normalisierungsfunktion fuer Import UND Suche
// (str/straße, ß/ss, Gross/klein, NFC). Sie liegt in `@fluvo/schemas`, weil sie die EINZIGE Schicht
// ist, die beide Nutzer erreichen koennen: der Import in `@fluvo/db` (db → schemas erlaubt) und die
// Suche `findStreetSuggestions` in `@fluvo/core` (core → schemas erlaubt). SQL kann NFC nicht,
// deshalb in TS (ADR 0029, AP-034 Plan).
//
// Vertrag fuer die Bau-Phase (Namen/Signaturen, aus `@fluvo/schemas`):
//   normalizeStreetName(raw: string): string
//     — bildet dieselbe Strasse in allen ueblichen Schreibweisen auf EINE kanonische Form ab; die
//       genaue Zielform bleibt der Umsetzung ueberlassen (hier wird nur Gleichheit/Praefix geprueft,
//       kein fester Zielstring — Verhalten, nicht Umsetzung).
//   normalizePostalCode(raw: string): string
//     — NFC, Leerzeichen entfernt (gemeinsame Form fuer den PLZ-Join Streets ↔ delivery_zone_areas).
//
// Beispiele sind oeffentliche, erfundene Strassennamen/PLZ (AP-033) — keine Personendaten.
import { normalizeStreetName, normalizePostalCode } from '@fluvo/schemas';

describe('normalizeStreetName (shared by import and search)', () => {
  it('treats Straße / Str. / STRASSE / strasse as the same street', () => {
    const forms = ['Hauptstraße', 'Hauptstr.', 'HAUPTSTRASSE', 'hauptstrasse'];
    const normalized = forms.map(normalizeStreetName);
    for (const n of normalized) {
      expect(n).toBe(normalized[0]);
    }
  });

  it('lets a typed prefix match the full street (hauptstr → Hauptstraße)', () => {
    // Die Suche bildet den Tipp-Praefix mit DERSELBEN Funktion ab und matcht per Praefix. Egal ob
    // die kanonische Form „strasse" ausschreibt oder auf „str" kuerzt — die Praefix-Beziehung haelt.
    const full = normalizeStreetName('Hauptstraße');
    const prefix = normalizeStreetName('hauptstr');
    expect(full.startsWith(prefix)).toBe(true);
  });

  it('normalises Unicode (NFC): precomposed ü equals base letter + combining diaeresis', () => {
    const precomposed = 'Müllerstraße (erfunden)'; // ü = U+00FC
    const decomposed = 'Müllerstraße (erfunden)'; // u + U+0308
    expect(precomposed).not.toBe(decomposed); // Rohformen sind wirklich verschiedene Strings.
    expect(normalizeStreetName(precomposed)).toBe(normalizeStreetName(decomposed));
  });
});

describe('normalizePostalCode (shared by import and search)', () => {
  it('strips spaces so "10 115" and "10115" match', () => {
    expect(normalizePostalCode('10 115')).toBe('10115');
    expect(normalizePostalCode('10 115')).toBe(normalizePostalCode('10115'));
  });
});
