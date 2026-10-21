import type { OrderStatus } from '@fluvo/schemas';

// Stand einer Bestellung als Wort (nie als Code, nie nur als Farbe). Wortlaut nach dem Prototyp
// (shared/data.js). `Record` über die Status-Union: ein neuer Zustand fehlt sonst dem Typprüfer.
export const STATUS_LABEL: Readonly<Record<OrderStatus, string>> = {
  received: 'Offen',
  delivered: 'Geliefert',
  handed_over: 'Übergeben',
  ended_unpaid: 'Nicht abgeholt oder nicht zugestellt',
  cancelled: 'Storniert',
};
