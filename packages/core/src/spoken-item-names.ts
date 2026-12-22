import type { Tx } from '@fluvo/db';
import { readOrderingMenu } from './ordering-menu.js';
import { spokenItemName } from './spoken-item.js';

// Die Namen dieser Gerichte, wie der Gast sie hoert (`spokenItemName`). Liest nur; was nicht auf der Karte steht, fehlt.
export async function readSpokenItemNames(
  tx: Tx,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const wanted = new Set(itemIds);
  const { categories } = await readOrderingMenu(tx);
  return new Map(
    categories.flatMap((c) =>
      c.items
        .filter((item) => wanted.has(item.id))
        .map((item) => [item.id, spokenItemName(categories, { item, category: c.name })] as const),
    ),
  );
}
