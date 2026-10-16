// Abschluss-Auswertung eines Werkzeug-Laufs. Eine PLZ ohne einzige Strasse ist fast immer ein Fehler
// (falsche PLZ, Grenze fehlt in OSM, stiller Serverabbruch), verworfene Zeilen fehlen spaeter in der
// Liste — beides soll laut auffallen und den Lauf als gescheitert markieren, statt still eine
// lueckenhafte Datei zu hinterlassen. Ausgegeben werden nur PLZ und Zaehler, keine Strassennamen.

export interface PostalCodeResult {
  readonly postalCode: string;
  // Zeilen, die die Pruefung bestanden haben und in die Datei gehen.
  readonly accepted: number;
  // Zeilen, die die Pruefung (StreetRowSchema) nicht bestanden haben.
  readonly rejected: number;
}

export interface RunSummary {
  readonly exitCode: 0 | 1;
  readonly lines: readonly string[];
}

export function summarizeRun(results: readonly PostalCodeResult[]): RunSummary {
  const accepted = results.reduce((sum, r) => sum + r.accepted, 0);
  const lines = [`${accepted} Zeilen geschrieben für ${results.length} PLZ.`];
  const empty = results.filter((r) => r.accepted === 0).map((r) => r.postalCode);
  const withRejected = results.filter((r) => r.rejected > 0);
  if (empty.length > 0) {
    lines.push(`FEHLER: Diese PLZ ergaben 0 Straßen: ${empty.join(', ')}`);
  }
  if (withRejected.length > 0) {
    lines.push('FEHLER: Zeilen verworfen (ungültige Namen oder PLZ):');
    for (const r of withRejected) lines.push(`  ${r.postalCode}: ${r.rejected} Zeilen verworfen`);
  }
  return { exitCode: empty.length > 0 || withRejected.length > 0 ? 1 : 0, lines };
}
