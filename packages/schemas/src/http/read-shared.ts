import { z } from 'zod';

// Gemeinsame Bausteine der Lese-Schemas mit Einzelpruefung (Karte, Orte, Strassen).

// IDs der Antwort nur auf das Format geprueft, wie Postgres sie als uuid speichert: auch ohne
// RFC-Version und -Variante. Die strenge Pruefung der Schreib-Schemas wuerde sonst eine gespeicherte
// Zeile ablehnen und die ganze Antwort kippen.
export const StoredIdSchema = z.guid();

// Feldpfad und Zod-Code einer Fehlpflege — fuers Log, nie der Wert selbst.
export type FieldIssue = { readonly path: string; readonly code: string };

export function fieldIssuesOf(error: {
  readonly issues: ReadonlyArray<{
    readonly path: ReadonlyArray<PropertyKey>;
    readonly code: string;
  }>;
}): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    code: issue.code,
  }));
}
