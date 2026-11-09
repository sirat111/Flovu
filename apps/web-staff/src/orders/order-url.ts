import { IncompleteOrderListItemSchema } from '@fluvo/schemas';

// Die geöffnete Bestellung steht als `?order=<uuid>` in der Adresse — damit die Zurück-Taste das Blatt
// schließt und ein Neuladen es wieder öffnet. In der Adresse steht nur die ID, nie Name, Telefon oder
// Adresse (Regel 8). Was keine UUID ist, wird ignoriert. Geprüft wird mit dem ID-Feld eines vorhandenen
// Leseschemas, damit es keine zweite Definition der Bestell-ID gibt.

const ORDER_PARAM = 'order';
const OrderIdSchema = IncompleteOrderListItemSchema.shape.id;

export function readOrderIdFromUrl(): string | null {
  const raw = new URLSearchParams(window.location.search).get(ORDER_PARAM);
  if (raw === null) return null;
  const parsed = OrderIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function urlWithOrder(id: string): string {
  return urlWithOrderAt(window.location.pathname, id);
}

// Dieselbe Adresse unter einem anderen Pfad (Wechsel von „Heute“ in die Übersicht).
export function urlWithOrderAt(pathname: string, id: string): string {
  return `${pathname}?${ORDER_PARAM}=${encodeURIComponent(id)}`;
}

export function urlWithoutOrder(): string {
  return window.location.pathname;
}

// Zustand der Verlaufseinträge: Detail-Blatt `{ order }`, Grund-Blatt darüber `{ order, layer: 'end' }`
// unter derselben Adresse. Beide tragen nur die ID (Regel 8).
const END_LAYER = 'end';

export function orderEntry(id: string): { readonly order: string } {
  return { order: id };
}

export function endLayerEntry(id: string): { readonly order: string; readonly layer: 'end' } {
  return { order: id, layer: END_LAYER };
}

function field(state: unknown, key: string): unknown {
  return typeof state === 'object' && state !== null ? Reflect.get(state, key) : undefined;
}

// Bestell-ID eines Eintrags, den diese Ansicht angelegt hat (Detail- oder Grund-Blatt).
export function orderIdOfEntry(state: unknown): string | null {
  const order = field(state, 'order');
  return typeof order === 'string' ? order : null;
}

export function isEndLayerEntry(state: unknown): boolean {
  return field(state, 'layer') === END_LAYER;
}
