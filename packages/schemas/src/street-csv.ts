import { StreetRowSchema, type StreetRow } from './street.js';

// Das neutrale CSV-Zwischenformat der Strassenliste (Regel 10: die Datenquelle ist austauschbar, der
// Import kennt nur dieses Format). Schreiber (OSM-Werkzeug) und Leser (`importStreets`) liegen hier
// zusammen, damit es genau eine Definition des Formats gibt.
//
// Format: Kopf `street,city,district,postal_code`; Komma als Trenner; ein Feld mit Komma oder
// Anfuehrungszeichen steht in Anfuehrungszeichen, "" maskiert ein Anfuehrungszeichen; ein leeres
// Feld ist NULL. Zeilenumbrueche in Feldern gibt es nicht (Steuerzeichen weist das Schema ab).

const HEADER = 'street,city,district,postal_code';
const FIELD_COUNT = 4;

function csvField(value: string | null): string {
  if (value === null) return '';
  return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function streetRowsToCsv(rows: readonly StreetRow[]): string {
  const lines = rows.map((r) =>
    [r.street, r.city, r.district, r.postal_code].map(csvField).join(','),
  );
  return [HEADER, ...lines].join('\n') + '\n';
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

// Wirft bei der ersten kaputten Zeile. Fehlertexte nennen nur Zeilennummer und Feldnamen, nie Werte:
// eine falsch belegte Quelle koennte etwas anderes als Strassennamen enthalten.
export function parseStreetCsv(csv: string): StreetRow[] {
  const lines = csv.split(/\r?\n/);
  // Eine abschliessende Leerzeile ist ueblich und keine kaputte Zeile.
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== HEADER) {
    throw new Error(`Strassen-CSV: Kopf muss „${HEADER}" sein`);
  }
  const rows: StreetRow[] = [];
  for (let n = 1; n < lines.length; n++) {
    const lineNo = n + 1;
    const fields = parseCsvLine(lines[n] ?? '');
    if (fields === null || fields.length !== FIELD_COUNT) {
      throw new Error(
        `Strassen-CSV: Zeile ${lineNo} ist kein gueltiger Datensatz mit ${FIELD_COUNT} Feldern`,
      );
    }
    const [street, city, district, postalCode] = fields;
    const parsed = StreetRowSchema.safeParse({
      street,
      city: city === '' ? null : city,
      district: district === '' ? null : district,
      postal_code: postalCode,
    });
    if (!parsed.success) {
      const names = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))];
      throw new Error(`Strassen-CSV: Zeile ${lineNo} ungueltig (Felder: ${names.join(', ')})`);
    }
    rows.push(parsed.data);
  }
  return rows;
}
