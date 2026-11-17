import { normalizeStreetRow, parseStreetCsv, type StreetRow } from '@fluvo/schemas';
import { MissingRowCountError } from './errors.js';
import { inMaintenanceTransaction, type MaintenanceClient } from './transaction.js';

// Import der gemeinsamen Strassenliste (ADR 0029) aus dem neutralen CSV-Zwischenformat
// (`parseStreetCsv` in @fluvo/schemas; Regel 10: die Datenquelle — heute das Werkzeug
// tools/osm-streets — ist austauschbar, der Import kennt nur dieses Format).
//
// Bewusst NICHT ueber `withTenant`: die Tabelle hat keine tenant_id, und nur die Rolle, die Migration
// 0011 ausgefuehrt hat, darf schreiben (Policy `streets_import`). `client` ist deshalb eine
// Migrator-Verbindung; mit `fluvo_app` scheitert der Import an den Rechten (42501).
//
// Ablauf: erst ALLE Zeilen pruefen, dann in einer Transaktion einfuegen. Eine kaputte Zeile bricht den
// ganzen Lauf laut ab, statt einen halben Bestand zu hinterlassen.

// Gross genug, um 1–1,5 Mio. Zeilen in vertretbarer Zeit zu laden, klein genug fuer die
// Parameter- und Speichergrenzen einer Abfrage.
const BATCH_SIZE = 1000;

// Die Zahl der eingefuegten Zeilen aus der Antwort der Verbindung. `client` ist die allgemeine Wartungsverbindung
// (dieselbe, die `openMaintenanceConnection` liefert), deren Antwort ungetypt ist; ein `pg.Client` nennt bei
// INSERT immer eine Zahl. Fehlt sie, waere jede Meldung „neu/schon vorhanden" geraten: laut abbrechen. Der Wurf
// faellt in die Transaktion, die damit zurueckrollt.
function insertedRowsOf(result: unknown): number {
  if (
    typeof result === 'object' &&
    result !== null &&
    'rowCount' in result &&
    typeof result.rowCount === 'number'
  ) {
    return result.rowCount;
  }
  throw new MissingRowCountError();
}

export interface ImportStreetsResult {
  readonly inserted: number;
  // Per Dubletten-Anker uebersprungen (schon vorhanden oder doppelt in der Datei).
  readonly skipped: number;
}

// Fuer Aufrufer, deren Datei aus eigener Hand stammt (Seed, Demo, Tests): wirft bei der ersten kaputten Zeile.
export async function importStreets(
  client: MaintenanceClient,
  csv: string,
): Promise<ImportStreetsResult> {
  return importStreetRows(client, parseStreetCsv(csv));
}

// Fuer Zeilen, die der Aufrufer schon mit `safeParseStreetCsv` geprueft hat: Der Betreiber-Befehl parst eine Datei
// bis 20 MB so nur einmal.
export async function importStreetRows(
  client: MaintenanceClient,
  streetRows: readonly StreetRow[],
): Promise<ImportStreetsResult> {
  const rows = streetRows.map((row) => ({ row, ...normalizeStreetRow(row) }));
  let inserted = 0;
  await inMaintenanceTransaction(client, async () => {
    for (let start = 0; start < rows.length; start += BATCH_SIZE) {
      const batch = rows.slice(start, start + BATCH_SIZE);
      // Spaltenweise als Arrays: eine feste, parametrisierte Abfrage je Stapel statt eines
      // zusammengesetzten VALUES-Strings.
      const res = await client.query(
        `insert into streets
           (street, city, district, postal_code,
            street_norm, city_norm, district_norm, postal_code_norm)
         select * from unnest(
           $1::text[], $2::text[], $3::text[], $4::text[],
           $5::text[], $6::text[], $7::text[], $8::text[])
         on conflict (postal_code_norm, street_norm, city_norm, district_norm) do nothing`,
        [
          batch.map((r) => r.row.street),
          batch.map((r) => r.row.city),
          batch.map((r) => r.row.district),
          batch.map((r) => r.row.postal_code),
          batch.map((r) => r.streetNorm),
          batch.map((r) => r.cityNorm),
          batch.map((r) => r.districtNorm),
          batch.map((r) => r.postalCodeNorm),
        ],
      );
      inserted += insertedRowsOf(res);
    }
  });
  return { inserted, skipped: rows.length - inserted };
}
