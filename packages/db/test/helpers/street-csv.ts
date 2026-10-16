import { streetRowsToCsv } from '@fluvo/schemas';

// Test-Helfer (AP-034): baut das neutrale Import-Zwischenformat (CSV mit den Spalten street, city,
// district, postal_code — Regel 10, austauschbare Datenquelle) aus erfundenen Zeilen. Das Format selbst
// kommt aus `streetRowsToCsv` (@fluvo/schemas), damit es nur EINE Definition gibt; der Helfer nimmt
// nur die bequemere Testform (optionale city/district, `postalCode`) entgegen.
// Beispiel-Strassennamen/Orte/PLZ sind oeffentlich und erfunden gekennzeichnet, keine Personendaten.

export interface StreetCsvRow {
  readonly street: string;
  readonly city?: string | null;
  readonly district?: string | null;
  readonly postalCode: string;
}

export function buildStreetCsv(rows: readonly StreetCsvRow[]): string {
  return streetRowsToCsv(
    rows.map((r) => ({
      street: r.street,
      city: r.city ?? null,
      district: r.district ?? null,
      postal_code: r.postalCode,
    })),
  );
}
