import {
  normalizeLocality,
  normalizePostalCode,
  normalizeStreetName,
  parseStreetCsv,
} from '@fluvo/schemas';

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

// Nur das, was der Import von der Verbindung braucht — ein `pg.Client` erfuellt es; Tests koennen die
// Verbindung am Rand ersetzen, ohne eine Datenbank.
export interface StreetImportClient {
  query(text: string, values?: unknown[]): Promise<{ readonly rowCount: number | null }>;
}

export interface ImportStreetsResult {
  readonly inserted: number;
  // Per Dubletten-Anker uebersprungen (schon vorhanden oder doppelt in der Datei).
  readonly skipped: number;
}

export async function importStreets(
  client: StreetImportClient,
  csv: string,
): Promise<ImportStreetsResult> {
  const rows = parseStreetCsv(csv).map((row) => ({
    row,
    streetNorm: normalizeStreetName(row.street),
    cityNorm: normalizeLocality(row.city),
    districtNorm: normalizeLocality(row.district),
    postalCodeNorm: normalizePostalCode(row.postal_code),
  }));
  let inserted = 0;
  await client.query('begin');
  try {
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
      inserted += res.rowCount ?? 0;
    }
    await client.query('commit');
  } catch (error) {
    // Der Ursprungsfehler ist die eigentliche Ursache und wird immer weitergeworfen. Scheitert auch
    // das Rollback (z. B. Verbindung weg), haengt es als `cause` daran, statt ihn zu ueberdecken —
    // die Datenbank verwirft die offene Transaktion dann ohnehin mit der Verbindung.
    try {
      await client.query('rollback');
    } catch (rollbackError) {
      if (error instanceof Error && error.cause === undefined) {
        error.cause = rollbackError;
      }
    }
    throw error;
  }
  return { inserted, skipped: rows.length - inserted };
}
