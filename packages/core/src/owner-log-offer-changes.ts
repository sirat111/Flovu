import type { ComboOfferUpdatedPayload, OfferUpdatedPayload } from '@fluvo/schemas';

// Was eine Aenderung an einem Angebot (ADR 0065) in einer Zeile des Inhaber-Protokolls zeigt.

type OfferEntryRole = OfferUpdatedPayload['items_added'][number]['role'];

function dishesOf(entries: OfferUpdatedPayload['items_added'], role: OfferEntryRole): Set<string> {
  return new Set(entries.filter((e) => e.role === role).map((e) => e.item_id));
}

// Wie viele Gerichte ein Patch aufnahm, herausnahm oder nur in anderen Groessen fuehrt (dasselbe Gericht geht und kommt);
// ein Gericht in mehreren Groessen zaehlt einmal.
export function dishCounts(p: OfferUpdatedPayload) {
  const added = dishesOf(p.items_added, 'include');
  const removed = dishesOf(p.items_removed, 'include');
  const resized = [...added].filter((id) => removed.has(id)).length;
  return {
    dishes_added: added.size - resized,
    dishes_removed: removed.size - resized,
    dishes_resized: resized,
    exceptions_added: dishesOf(p.items_added, 'exclude').size,
    exceptions_removed: dishesOf(p.items_removed, 'exclude').size,
  };
}

// Was eine Kombi-Aenderung im Protokoll zeigt: wie beim Tagespreis, Gerichte und Ausnahmen als 0, dazu ob die
// Bestandteile ersetzt wurden.
export function comboChanges(p: ComboOfferUpdatedPayload) {
  return {
    name_changed: p.name_changed,
    ...(p.price_cents === undefined
      ? {}
      : { price: { from_cents: p.price_cents.from, to_cents: p.price_cents.to } }),
    ...(p.weekdays === undefined ? {} : { weekdays: p.weekdays }),
    ...(p.order_types === undefined ? {} : { order_types: p.order_types }),
    ...(p.holidays === undefined ? {} : { holidays: p.holidays }),
    dishes_added: 0,
    dishes_removed: 0,
    dishes_resized: 0,
    exceptions_added: 0,
    exceptions_removed: 0,
    components_changed: p.components_replaced,
  };
}
