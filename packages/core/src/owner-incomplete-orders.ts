import { sql, type Tx } from '@fluvo/db';
import {
  OPEN_STATES,
  type IncompleteOrderListItem,
  type IncompleteSourceName,
  type OwnerIncompleteOrder,
  type OwnerIncompleteOrders,
} from '@fluvo/schemas';
import { readDayPage } from './day-orders.js';
import type { DayContext } from './order-list-rows.js';
import { ORDER_LIST_LIMIT, readTodayOrders } from './order-reads.js';
import { readOutageOrders } from './outage-orders.js';
import { TENANT } from './sql-helpers.js';

// Unvollständig gespeicherte Bestellungen für den Inhaber (ADR 0041, Ergänzung 2026-11-10). Damit keine lautlos
// verloren geht, liest der Inhaber genau das, was die Lesewege der Annahme aussortieren, statt die Prüfregeln ein
// zweites Mal zu formulieren. Ob eine Bestellung noch offen ist, sagt ihr Zustand jetzt. Personenfrei: nur ID,
// Nummer, Geschäftstag, Problemart.

export interface IncompleteSourcePage {
  readonly incomplete: readonly IncompleteOrderListItem[];
  readonly truncated: boolean;
}

export interface IncompleteSource {
  readonly name: IncompleteSourceName;
  readonly read: (tx: Tx) => Promise<IncompleteSourcePage>;
}

// Wird je nicht lesbarer Quelle gerufen; die Antwort nennt sie unter `unchecked`.
export type IncompleteUnreadableHook = (source: IncompleteSourceName, error: unknown) => void;

// Die Quellen zu einem Geschäftstag: die offene Liste (alle Tage), die Tagesliste dieses Tages (offene wie beendete,
// auch eine gestern beendete, wenn `day` gestern ist; „erledigt heute“ steckt darin) und der Stand für den
// Internetausfall. Den Stand liest nur er mit Gerichten; nur er sortiert eine offene Bestellung aus, deren
// eingefrorene Positionen kaputt sind. Ihn mitzulesen ist eine bewusste Abwägung: Offen sind in einem kleinen
// Restaurant wenige Bestellungen, und eine eigene Prüfung der Positionen wäre eine zweite Fassung derselben Regel.
// Er steht zuletzt: Seine Einträge prüft er nicht selbst gegen die Form, deshalb gilt bei derselben Bestellung die
// geprüfte Problemart der Listen davor (die erste gewinnt).
export function incompleteSourcesOf(now: Date, day: DayContext): readonly IncompleteSource[] {
  return incompleteSourcesOfDays(now, [day]);
}

// Dieselben Quellen zu mehreren Geschäftstagen: je Tag seine Tagesliste, die offene Liste und der Stand nur einmal.
export function incompleteSourcesOfDays(
  now: Date,
  days: readonly DayContext[],
): readonly IncompleteSource[] {
  return [
    { name: 'open_list', read: (tx) => readTodayOrders(tx, 'open', now) },
    ...days.map((day): IncompleteSource => ({
      name: 'day_list',
      read: (tx) => readDayPage(tx, day, { limit: ORDER_LIST_LIMIT }),
    })),
    {
      name: 'outage_stand',
      read: (tx) => readOutageOrders(tx, now, { limit: ORDER_LIST_LIMIT }),
    },
  ];
}

async function openIdsOf(tx: Tx, ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const res = await tx.execute<{ id: string }>(sql`
    select o.id
      from orders o
     where o.tenant_id = ${TENANT}
       and o.id in ${[...ids]}
       and o.status in ${[...OPEN_STATES]}
  `);
  return new Set(res.rows.map((row) => row.id));
}

// Je Quelle ein Sicherungspunkt: Scheitert eine Abfrage, bleibt die Transaktion für den Rest der Seite nutzbar. Ohne
// Haken geht der Fehler weiter, damit er nie still verschwindet.
async function attempt<T>(
  tx: Tx,
  name: IncompleteSourceName,
  read: (sp: Tx) => Promise<T>,
  onUnreadable: IncompleteUnreadableHook | undefined,
): Promise<T | null> {
  if (onUnreadable === undefined) return tx.transaction(read);
  try {
    return await tx.transaction(read);
  } catch (error) {
    onUnreadable(name, error);
    return null;
  }
}

// Je Bestellung ein Eintrag (die erste Problemart gilt), ältester Geschäftstag zuerst.
export async function readOwnerIncompleteOrders(
  tx: Tx,
  sources: readonly IncompleteSource[],
  keep: (item: IncompleteOrderListItem) => boolean,
  onUnreadable?: IncompleteUnreadableHook,
): Promise<OwnerIncompleteOrders> {
  const byId = new Map<string, IncompleteOrderListItem>();
  const unchecked: IncompleteSourceName[] = [];
  let truncated = false;
  for (const source of sources) {
    const page = await attempt(tx, source.name, source.read, onUnreadable);
    if (page === null) {
      unchecked.push(source.name);
      continue;
    }
    truncated = truncated || page.truncated;
    for (const item of page.incomplete) {
      if (keep(item) && !byId.has(item.id)) byId.set(item.id, item);
    }
  }
  const ids = [...byId.keys()];
  const open = await attempt(tx, 'order_state', (sp) => openIdsOf(sp, ids), onUnreadable);
  if (open === null) unchecked.push('order_state');
  const orders: OwnerIncompleteOrder[] = [...byId.values()]
    .sort((a, b) => a.business_date.localeCompare(b.business_date))
    // Ist der Zustand nicht lesbar, gilt eine Bestellung als offen: lieber einmal zu viel zum Beenden genannt als
    // eine offene übersehen.
    .map((item) => ({ ...item, open: open === null || open.has(item.id) }));
  return { orders, truncated, unchecked };
}
