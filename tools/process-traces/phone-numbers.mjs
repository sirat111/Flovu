// Mobilnummern in Code und Testdaten nur aus den Bereichen, die niemandem gehören: Das Repo ist öffentlich, und eine
// ausgedachte Nummer kann vergeben sein. Festnetz prüft die Regel nicht (üblich ist +49 30 23125 000 bis 999, ebenfalls
// reserviert); die Ortsvorwahlen gäben zu viele Fehlalarme.

// „Drama Numbers“ der Bundesnetzagentur für Medienproduktionen, Stand 2026-12-26, ohne führende 0:
// https://www.bundesnetzagentur.de/DE/Fachthemen/Telekommunikation/Nummerierung/DramaNumbers/artikel.html
const RESERVED = new RegExp(
  `^(?:${[
    '17139200\\d\\d',
    '176040690\\d\\d',
    '15228817386',
    '15228895456',
    '15254599371',
    '1729925904',
    '1729968532',
    '1729973185',
    '1729973186',
    '1729980752',
    '1749091317',
    '1749464308',
  ].join('|')})`,
);

// 015x, 0160, 0162, 0163 und 017x mit mindestens sieben Ziffern dahinter; kürzer erreicht niemanden.
const GAP = String.raw`[\s()/.–-]{0,3}`;
const COUNTRY = [
  String.raw`(?:\+|%2B|00)49${GAP}(?:0${GAP})?`,
  // Ohne Vorzeichen kein Punkt dahinter, sonst zählten Kommazahlen wie Koordinaten.
  String.raw`49[\s()/-]{0,3}(?:0[\s()/-]{0,3})?`,
  // Eine einzelne 0 mit Abstand nur, wenn danach eine Vorwahl steht: `0 1700000000` ist eine Zahl neben einer Uhrzeit.
  String.raw`0(?:\)|[\s()/-]{1,3}(?=1\d\d\D))?`,
].join('|');
const MOBILE = new RegExp(String.raw`(?<![\w.-])(?:${COUNTRY})(1(?:5\d|6[023]|7\d)(?:${GAP}\d){7,})`, 'gi');
// Kennungen dürfen wie eine Nummer beginnen.
const UUID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;

/**
 * Mobilnummern außerhalb der reservierten Bereiche, je Zeile ab 1 gezählt.
 * @param {string} text
 * @returns {import('./process-traces.mjs').Trace[]}
 */
export function findUnreservedMobiles(text) {
  return text.split(/\r?\n/).flatMap((content, index) =>
    [...content.replace(UUID, '#').matchAll(MOBILE)]
      .filter(([, national]) => !RESERVED.test(national.replace(/\D/g, '')))
      .map(([match]) => ({ line: index + 1, match, content: content.trim() })),
  );
}

// Bekannte Stellen, die noch eine solche Nummer tragen: je Datei genau diese. Ist sie ersetzt, fällt der Eintrag weg.
/** @type {Record<string, string>} */
const STILL_OPEN = {
  'apps/web-staff/src/today/day-search.test.ts': '0170 1234567',
  'packages/modules/voice/test/fallback-agent-spec.test.ts': '+491712312520',
};

/** @param {{ file: string, match: string }} found */
export function isStillOpen({ file, match }) {
  return STILL_OPEN[file] === match;
}
