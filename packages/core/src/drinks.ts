import { sql, type Tx } from '@fluvo/db';
import { TENANT } from './sql-helpers.js';

// Die Getraenke der Karte. Ein eigenes Merkmal gibt es nicht; gepflegt ist der Steuersatz, und den vollen tragen die
// Getraenke. Ist er falsch gepflegt, findet der Gast ein Getraenk nur ueber seinen Namen, oder eine Speise auch ueber
// ihre Wahl; entschieden wird nichts Falsches, denn der Satz nennt, was gefunden ist. Die Karte der Annahme
// (`readOrderingMenu`) fuehrt den Steuersatz nicht. Laeuft im `withTenant`-Kontext des Aufrufers.
export async function readDrinkIds(tx: Tx): Promise<ReadonlySet<string>> {
  const { rows } = await tx.execute<{ id: string }>(
    sql`select id from menu_items
        where tenant_id = ${TENANT} and archived_at is null and tax_rate = 'standard'`,
  );
  return new Set(rows.map((row) => row.id));
}
