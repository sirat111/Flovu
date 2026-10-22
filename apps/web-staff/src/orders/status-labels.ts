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

// Ende ohne Übergabe, dessen Grund als Wort nichts sagt („Sonstiges“): dann der allgemeine Stand. Ein
// eigener Wortlaut neben STATUS_LABEL, damit beide Formulierungen an einer Stelle stehen.
export const ENDED_WITHOUT_HANDOVER_LABEL = 'Beendet ohne Übergabe';
