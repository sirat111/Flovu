import { z } from 'zod';
import type { OverpassElement } from './overpass-to-rows.js';

// Bewertung einer Overpass-Antwort mit HTTP 200. Overpass meldet Abbrueche (Zeit- oder
// Speichergrenze des Servers) NICHT ueber den HTTP-Status, sondern mit leeren oder unvollstaendigen
// `elements` und einem `remark` wie „runtime error: Query timed out …". Ohne diese Pruefung sahe
// das aus wie „diese PLZ hat keine Strassen".

// Nur die Felder, die die Umwandlung braucht; alles andere der Antwort wird ignoriert.
const OverpassResponseSchema = z.object({
  elements: z.array(
    z.object({
      type: z.string(),
      tags: z.record(z.string(), z.string()).optional(),
    }),
  ),
});

// Ein `remark` zeigt einen Abbruch auf Serverseite an; ein anderer Server oder ein spaeterer Versuch
// kann gelingen. Zuerst geprueft und unabhaengig von `elements`: eine vollstaendige Antwort traegt
// normalerweise kein remark, und schon gelieferte elements koennen abgeschnitten sein. Bewusst
// konservativ — lieber einmal zu oft wiederholen als eine lueckenhafte Liste schreiben.
const RemarkSchema = z.object({ remark: z.string().trim().min(1) });

export type OverpassVerdict =
  | { readonly kind: 'ok'; readonly elements: readonly OverpassElement[] }
  | { readonly kind: 'retry'; readonly reason: string }
  | { readonly kind: 'invalid' };

export function evaluateOverpassResponse(body: unknown): OverpassVerdict {
  if (RemarkSchema.safeParse(body).success) {
    // Nur eine feste Kurzform als Grund — der Text der Gegenseite gehoert nicht ins Log.
    return { kind: 'retry', reason: 'Overpass-Abbruch (remark)' };
  }
  const parsed = OverpassResponseSchema.safeParse(body);
  if (!parsed.success) return { kind: 'invalid' };
  return { kind: 'ok', elements: parsed.data.elements };
}
