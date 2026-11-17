import { StreetRowSchema, type StreetRow } from './street.js';

// Das neutrale CSV-Zwischenformat der Strassenliste (Regel 10: die Datenquelle ist austauschbar, der
// Import kennt nur dieses Format). Schreiber (OSM-Werkzeug) und Leser (`importStreets`) liegen hier
// zusammen, damit es genau eine Definition des Formats gibt.
//
// Format: Kopf `street,city,district,postal_code`; Komma als Trenner; ein Feld mit Komma oder
// Anfuehrungszeichen steht in Anfuehrungszeichen, "" maskiert ein Anfuehrungszeichen; ein leeres
// Feld ist NULL. Zeilenumbrueche in Feldern gibt es nicht (Steuerzeichen weist das Schema ab).

// Exportiert, damit Meldungen ueber einen falschen Kopf den richtigen nennen koennen.
export const STREET_CSV_HEADER = 'street,city,district,postal_code';
const FIELD_COUNT = 4;

function csvField(value: string | null): string {
  if (value === null) return '';
  return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function streetRowsToCsv(rows: readonly StreetRow[]): string {
  const lines = rows.map((r) =>
    [r.street, r.city, r.district, r.postal_code].map(csvField).join(','),
  );
  return [STREET_CSV_HEADER, ...lines].join('\n') + '\n';
}

// `null` = Zeile syntaktisch kaputt (offenes Anfuehrungszeichen, Zeichen nach dem schliessenden).
function parseCsvLine(line: string): string[] | null {
  const fields: string[] = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (line[i] === '"') {
      i++;
      for (;;) {
        if (i >= line.length) return null;
        const ch = line[i];
        if (ch === '"') {
          if (line[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        field += ch;
        i++;
      }
      if (i < line.length && line[i] !== ',') return null;
    } else {
      const next = line.indexOf(',', i);
      const end = next === -1 ? line.length : next;
      field = line.slice(i, end);
      if (field.includes('"')) return null;
      i = end;
    }
    fields.push(field);
    if (i >= line.length) return fields;
    i++; // Komma ueberspringen
  }
}

export type StreetCsvField = keyof StreetRow;

// Eine Zeile, die nicht in die Liste darf: nur Zeilennummer, Art und Feldnamen, nie Werte. Eine falsch belegte
// Quelle koennte etwas anderes als Strassennamen enthalten, und die Meldungen landen auf dem Bildschirm des
// Betreibers. `header`: Kopf fehlt oder ist ein anderer; danach wird nichts weiter geprueft, alles waeren
// Folgefehler. `malformed`: kein Datensatz mit vier Feldern (offenes Anfuehrungszeichen, zu viele oder zu wenige).
export type StreetCsvError =
  | { readonly line: number; readonly problem: 'header' }
  | { readonly line: number; readonly problem: 'malformed' }
  | {
      readonly line: number;
      readonly problem: 'invalid_fields';
      readonly fields: readonly StreetCsvField[];
    };

// `errors` haelt hoechstens `MAX_STREET_CSV_ERRORS` Eintraege (die ersten in Dateireihenfolge), `errorCount` zaehlt alle.
export type StreetCsvResult =
  | { readonly ok: true; readonly rows: StreetRow[] }
  | {
      readonly ok: false;
      readonly errors: readonly StreetCsvError[];
      readonly errorCount: number;
    };

// Eine 20-MB-Datei aus lauter kaputten Zeilen ergaebe sonst Hunderttausende Fehlerobjekte; zum Berichtigen reichen
// die ersten und die Gesamtzahl.
export const MAX_STREET_CSV_ERRORS = 1000;

// In Spaltenreihenfolge, damit die Feldnamen einer Meldung immer gleich geordnet sind.
const FIELDS: readonly StreetCsvField[] = ['street', 'city', 'district', 'postal_code'];

// Obergrenze einer Datei fuer den Betreiber-Befehl: die Strassen einiger PLZ, nicht ganz Deutschland auf einmal.
// Der Befehl haelt Datei und Zeilen ganz im Speicher.
export const MAX_STREET_CSV_BYTES = 20 * 1024 * 1024;

// Prueft die ganze Datei ohne Wurf und zaehlt ALLE kaputten Zeilen (die ersten in Dateireihenfolge mit Zeilennummer),
// damit der Betreiber sie in einem Durchgang berichtigen kann. Zeilen zaehlen ab 1; der Kopf ist Zeile 1.
export function safeParseStreetCsv(csv: string): StreetCsvResult {
  const lines = csv.split(/\r?\n/);
  // Eine abschliessende Leerzeile ist ueblich und keine kaputte Zeile.
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== STREET_CSV_HEADER) {
    return { ok: false, errors: [{ line: 1, problem: 'header' }], errorCount: 1 };
  }
  const rows: StreetRow[] = [];
  const errors: StreetCsvError[] = [];
  let errorCount = 0;
  const reject = (error: StreetCsvError): void => {
    errorCount += 1;
    if (errors.length < MAX_STREET_CSV_ERRORS) errors.push(error);
  };
  for (let n = 1; n < lines.length; n++) {
    const line = n + 1;
    const fields = parseCsvLine(lines[n] ?? '');
    if (fields === null || fields.length !== FIELD_COUNT) {
      reject({ line, problem: 'malformed' });
      continue;
    }
    const [street, city, district, postalCode] = fields;
    const parsed = StreetRowSchema.safeParse({
      street,
      city: city === '' ? null : city,
      district: district === '' ? null : district,
      postal_code: postalCode,
    });
    if (parsed.success) {
      rows.push(parsed.data);
    } else {
      const invalid = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      reject({
        line,
        problem: 'invalid_fields',
        fields: FIELDS.filter((field) => invalid.has(field)),
      });
    }
  }
  return errorCount === 0 ? { ok: true, rows } : { ok: false, errors, errorCount };
}

// Wirft bei der ersten kaputten Zeile; fuer Aufrufer, deren Datei aus eigener Hand stammt (Seed, Demo, Tests).
// Fehlertexte nennen nur Zeilennummer und Feldnamen, nie Werte.
export function parseStreetCsv(csv: string): StreetRow[] {
  const result = safeParseStreetCsv(csv);
  if (result.ok) return result.rows;
  const first = result.errors[0];
  if (first === undefined || first.problem === 'header') {
    throw new Error(`Strassen-CSV: Kopf muss „${STREET_CSV_HEADER}" sein`);
  }
  if (first.problem === 'malformed') {
    throw new Error(
      `Strassen-CSV: Zeile ${first.line} ist kein gueltiger Datensatz mit ${FIELD_COUNT} Feldern`,
    );
  }
  throw new Error(
    `Strassen-CSV: Zeile ${first.line} ungueltig (Felder: ${first.fields.join(', ')})`,
  );
}
