import type { LargeOrderSettings } from '@fluvo/schemas';

// Grossbestellung im Gespraech (FA-01 9b): Mehr Artikel als die Grenze des Restaurants legt die KI nicht selbst an, ein
// Mensch uebernimmt; ausser es bleibt bis zur Wunschzeit genug Vorlauf. Gezaehlt werden Stuecke: jede Position mit ihrer
// Menge, auch Getraenke und die Teile einer Kombi, die je eine Position sind; Extras nicht. Rein, die Uhr kommt herein.

const MS_PER_HOUR = 3_600_000;

export interface SizedOrder {
  readonly items: readonly { readonly quantity: number }[];
  // `null`: so bald wie moeglich.
  readonly requestedAt: Date | null;
}

export function largeOrderVerdict(
  { items, requestedAt }: SizedOrder,
  { threshold_items, lead_hours }: LargeOrderSettings,
  now: Date,
): 'accepted' | 'needs_human' {
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  if (count <= threshold_items) return 'accepted';
  if (requestedAt === null) return 'needs_human';
  const lead = requestedAt.getTime() - now.getTime();
  return lead >= lead_hours * MS_PER_HOUR ? 'accepted' : 'needs_human';
}
