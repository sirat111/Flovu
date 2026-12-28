import { sql, type Tx } from '@fluvo/db';
import {
  fieldIssuesOf,
  incompleteMenuItemKey,
  type FieldIssue,
  type IncompleteMenuItem,
} from '@fluvo/schemas';
import {
  PublicMenuItemSchema,
  PublicMenuSchema,
  type PublicMenu,
  type PublicMenuItem,
} from '@fluvo/schemas/site';
import { readOrderingMenu } from './ordering-menu.js';
import { TENANT } from './sql-helpers.js';

// Die oeffentliche Karte fuer die Website (ADR 0078 Punkt 5): Sie baut auf `readOrderingMenu` auf, damit Website
// und Annahme dieselben Gerichte, Groessen und Preise zeigen (Regel 9), und ergaenzt nur Beschreibung und Allergene,
// die die Annahme bewusst nicht liest (Q17). Laeuft im `withTenant`-Kontext des Aufrufers.
//
// Ein Artikel, dessen Allergene sich nicht als die Liste nach LMIV lesen lassen, faellt hier zusaetzlich heraus:
// Eine falsche Allergen-Angabe vor dem Kauf wiegt schwerer als ein fehlendes Gericht auf der Website. Ein Extra ohne
// jeden Aufpreis fehlt ebenfalls; es waere bei keiner Groesse bestellbar.

export interface ReadPublicMenuOptions {
  // Ein Kanal fuer alles, was auf der Website fehlt: je Eintrag einmal, mit Feldpfaden und Zod-Codes, nie Werten.
  // Leer sind die Codes, wenn der Grund allein schon alles sagt (etwa `no_size`). Der Leseweg loggt nicht selbst.
  readonly onInvalid?: (entry: IncompleteMenuItem, issues: readonly FieldIssue[]) => void;
}

type DetailRow = { id: string; description: string | null; allergens: unknown };

export async function readPublicMenu(
  tx: Tx,
  settings: ReadPublicMenuOptions = {},
): Promise<PublicMenu> {
  // `readOrderingMenu` nennt Codes nur fuer manche Eintraege unter `incomplete`; gesammelt, damit jeder Eintrag
  // genau einmal und mit seinen Codes gemeldet wird.
  const orderingIssues = new Map<string, readonly FieldIssue[]>();
  const menu = await readOrderingMenu(tx, {
    onInvalid: (entry, issues) => orderingIssues.set(incompleteMenuItemKey(entry), issues),
  });
  for (const entry of menu.incomplete) {
    settings.onInvalid?.(entry, orderingIssues.get(incompleteMenuItemKey(entry)) ?? []);
  }

  const details = await tx.execute<DetailRow>(sql`
    select id, description, allergens
      from menu_items
     where tenant_id = ${TENANT} and archived_at is null
  `);
  const detailsById = new Map(details.rows.map((row) => [row.id, row]));

  const categories: { name: string; items: PublicMenuItem[] }[] = [];
  for (const category of menu.categories) {
    const items: PublicMenuItem[] = [];
    for (const item of category.items) {
      const detail = detailsById.get(item.id);
      // Zwischen beiden Abfragen derselben Transaktion entfernt: nicht mehr auf der Karte.
      if (detail === undefined) continue;
      const checked = PublicMenuItemSchema.safeParse({
        name: item.name,
        item_number: item.item_number,
        description:
          detail.description === null || detail.description.trim() === ''
            ? null
            : detail.description,
        allergens: detail.allergens,
        available: item.available,
        variants: item.variants,
        // Der fehlende Aufpreis steht schon als `surcharge_missing` unter `incomplete`.
        options: item.options
          .filter((option) => option.surcharges.length > 0)
          .map((option) => ({ name: option.name, surcharges: option.surcharges })),
        // Wie bei der Annahme: aktive Gruppen mit aktiven Wahlen in ihrer Reihenfolge; ein Gericht mit einer Gruppe
        // ohne Wahl steht schon als `no_choice` unter `incomplete`. Nur Anzeige, deshalb ohne Kennungen.
        choice_groups: item.choice_groups.map((group) => ({
          name: group.name,
          choices: group.choices.map((choice) => ({
            name: choice.name,
            surcharge_cents: choice.surcharge_cents,
          })),
        })),
      });
      if (!checked.success) {
        settings.onInvalid?.(
          { item_id: item.id, problem: 'invalid_item' },
          fieldIssuesOf(checked.error),
        );
        continue;
      }
      items.push(checked.data);
    }
    // Eine Kategorie ohne zeigbaren Artikel fehlt, wie auf der Karte der Annahme.
    if (items.length > 0) categories.push({ name: category.name, items });
  }
  // Jeder Artikel ist schon einzeln geprueft; scheitert das Ganze, ist es ein Programmfehler, kein Pflegefall.
  return PublicMenuSchema.parse({ categories });
}
