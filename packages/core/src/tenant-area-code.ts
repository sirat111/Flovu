import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  type AreaCodeRekeyCounts,
  dialablePhoneKeyOf,
  phoneKeyOf,
  type PhoneKeyRule,
  SetTenantAreaCodeInputSchema,
  type SetTenantAreaCodeInput,
  type SetTenantAreaCodeResult,
  TenantAreaCodeChangedPayloadSchema,
} from '@fluvo/schemas';
import type { Clock } from './deps.js';
import { eraseMergedCustomers } from './erase-customer-data.js';
import { assertAffected, assertRecorded, TENANT } from './sql-helpers.js';
import { isSameNumber } from './tenant-phones.js';

// Ortsvorwahl des Restaurants setzen oder zuruecknehmen (E16, ADR 0066 Nachtrag 2026-12-11). Weil sie in jeden
// Suchschluessel einer Ortsnummer eingeht, stellt derselbe Schritt den Bestand dieses Restaurants um: die Schluessel
// der Kundeneintraege, der Kundendaten der Bestellungen und der Rueckruf-Zettel (ADR 0074), jeweils neu gebildet aus der gespeicherten Rufnummer mit
// derselben Regel `phoneKeyOf`, also ohne zweite Regel in SQL. Fallen dabei zwei Kundeneintraege auf denselben
// Schluessel, bleibt der mit der juengeren Einwilligung; die Bestellungen des aelteren verweisen danach auf ihn, und der
// aeltere geht ueber den Loeschweg (Loeschregister, `consent.revoked`). Alles in einer Transaktion: entweder ist die
// Vorwahl gesetzt und der Bestand umgestellt, oder nichts davon.
//
// Gleichzeitige Bestellungen, Rueckruf-Zettel und Loeschwege mit Rufnummer warten: Sie lesen die Regel mit einer Lesesperre auf der Zeile des
// Restaurants, die hier gesperrt ist. Personendaten verlassen die Funktion nie; Ergebnis und Ereignis tragen nur Anzahlen.

const NOTHING: AreaCodeRekeyCounts = {
  customers_rekeyed: 0,
  orders_rekeyed: 0,
  customers_merged: 0,
};

// Kundendaten werden in Bloecken umgestellt, damit eine Anweisung nie zu viele Parameter traegt.
const DETAILS_BATCH = 500;

type TenantRow = { area_code: string | null; phone: string | null; transfer_phone: string | null };
type CustomerRow = { id: string; phone_display: string; phone_key: string };
type TicketRow = { id: string; callback_phone: string; callback_phone_key: string };
type DetailsRow = { order_id: string; contact_phone: string; contact_phone_key: string | null };

interface Rekeyed {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

// Je kuenftigem Schluessel genau ein Eintrag: der bleibende und die zusammenzufuehrenden.
function planCustomers(
  rows: readonly CustomerRow[],
  rule: PhoneKeyRule,
): { readonly keep: readonly Rekeyed[]; readonly merges: ReadonlyMap<string, readonly string[]> } {
  const groups = new Map<string, CustomerRow[]>();
  for (const row of rows) {
    // Die Anzeige-Nummer ergab beim Merken einen Schluessel; sie ergibt auch jetzt einen. Falls nicht, bleibt der alte.
    const key = phoneKeyOf(row.phone_display, rule) ?? row.phone_key;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const keep: Rekeyed[] = [];
  const merges = new Map<string, readonly string[]>();
  for (const [key, group] of groups) {
    // Die Zeilen kommen sortiert, juengste Einwilligung zuerst (siehe `selectCustomers`).
    const [winner, ...losers] = group;
    if (winner === undefined) continue;
    keep.push({ id: winner.id, from: winner.phone_key, to: key });
    if (losers.length > 0) {
      merges.set(
        winner.id,
        losers.map((row) => row.id),
      );
    }
  }
  return { keep, merges };
}

// Stellt die Schluessel der bleibenden Eintraege um. Ein Schluessel ist je Restaurant eindeutig; damit keine
// Zwischenstufe mit einem noch belegten Schluessel kollidiert, kommt jeder Eintrag erst dran, wenn sein Ziel frei ist.
async function rekeyCustomers(tx: Tx, rekeyed: readonly Rekeyed[]): Promise<number> {
  let pending = rekeyed.filter((row) => row.from !== row.to);
  const total = pending.length;
  const held = new Set(rekeyed.map((row) => row.from));
  while (pending.length > 0) {
    const ready = pending.filter((row) => !held.has(row.to));
    // Ein Ring aus Schluesseln entsteht aus der Regel nicht; waere es doch so, lieber laut als halb umgestellt.
    if (ready.length === 0)
      throw new Error('setTenantAreaCode: Schluessel lassen sich nicht ordnen');
    for (const row of ready) {
      const res = await tx.execute(sql`
        update customers set phone_key = ${row.to} where tenant_id = ${TENANT} and id = ${row.id}
      `);
      assertAffected(res, 'setTenantAreaCode: Kundeneintrag trotz Sperre ohne Wirkung');
      held.delete(row.from);
      held.add(row.to);
    }
    const done = new Set(ready.map((row) => row.id));
    pending = pending.filter((row) => !done.has(row.id));
  }
  return total;
}

// Alle Kundeneintraege des Restaurants, gesperrt, juengste Einwilligung zuerst; bei Gleichstand die juengere
// Bestellung, dann die Kennung, damit fest ist, welcher Eintrag bleibt. Sortiert wird in der Datenbank, nicht mit
// Zeitpunkten in JavaScript.
async function selectCustomers(tx: Tx): Promise<readonly CustomerRow[]> {
  const res = await tx.execute<CustomerRow>(sql`
    select id, phone_display, phone_key
      from customers where tenant_id = ${TENANT}
     order by consent_logged_at desc, last_order_at desc nulls last, id
       for update
  `);
  return res.rows;
}

// Die Bestellungen eines zusammengefuehrten Eintrags verweisen danach auf den bleibenden, und der bleibende uebernimmt
// die juengste Bestellung der Gruppe: Sonst liefe seine Loeschfrist ab, obwohl der Kunde zuletzt unter dem anderen
// Eintrag bestellt hat.
async function mergeInto(tx: Tx, merges: ReadonlyMap<string, readonly string[]>): Promise<void> {
  for (const [winnerId, loserIds] of merges) {
    await tx.execute(sql`
      update order_customer_details set customer_id = ${winnerId}
       where tenant_id = ${TENANT} and customer_id in ${[...loserIds]}
    `);
    await tx.execute(sql`
      update customers
         set last_order_at = (
           select max(g.last_order_at) from customers g
            where g.tenant_id = ${TENANT} and g.id in ${[winnerId, ...loserIds]}
         )
       where tenant_id = ${TENANT} and id = ${winnerId}
    `);
  }
}

async function rekeyOrderDetails(tx: Tx, rule: PhoneKeyRule): Promise<number> {
  const res = await tx.execute<DetailsRow>(sql`
    select order_id, contact_phone, contact_phone_key
      from order_customer_details
     where tenant_id = ${TENANT} and contact_phone is not null
     order by order_id
  `);
  const changed = res.rows
    .map((row) => ({ orderId: row.order_id, key: phoneKeyOf(row.contact_phone, rule) }))
    .filter((row, i) => row.key !== res.rows[i]?.contact_phone_key);
  for (let start = 0; start < changed.length; start += DETAILS_BATCH) {
    const batch = changed.slice(start, start + DETAILS_BATCH);
    const values = sql.join(
      batch.map((row) => sql`(${row.orderId}::uuid, ${row.key}::text)`),
      sql`, `,
    );
    await tx.execute(sql`
      update order_customer_details d
         set contact_phone_key = v.phone_key
        from (values ${values}) as v(order_id, phone_key)
       where d.tenant_id = ${TENANT} and d.order_id = v.order_id
    `);
  }
  return changed.length;
}

// Auch erledigte Zettel: Auskunft und Loeschung suchen sie ueber denselben Schluessel. Es sind wenige, sie leben Tage.
async function rekeyCallbackTickets(tx: Tx, rule: PhoneKeyRule): Promise<void> {
  const res = await tx.execute<TicketRow>(sql`
    select id, callback_phone, callback_phone_key
      from callback_tickets
     where tenant_id = ${TENANT} and callback_phone is not null
     order by id
  `);
  for (const row of res.rows) {
    const key = dialablePhoneKeyOf(row.callback_phone, rule) ?? row.callback_phone_key;
    if (key === row.callback_phone_key) continue;
    // Kein Treffer heisst: Der Zettel ist seit dem Lesen geloescht.
    await tx.execute(sql`
      update callback_tickets set callback_phone_key = ${key} where tenant_id = ${TENANT} and id = ${row.id}
    `);
  }
}

export async function setTenantAreaCode(
  tx: Tx,
  input: SetTenantAreaCodeInput,
  deps: Clock,
): Promise<SetTenantAreaCodeResult> {
  const parsed = SetTenantAreaCodeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (data.role_of_caller !== 'owner') return { ok: false, error: 'forbidden' };

  // `for no key update`: haelt Bestellungen und Loeschwege an, die die Regel mit `for share` lesen, laesst aber die
  // Pruefung von Fremdschluesseln auf `tenants` durch — sonst warteten alle Einfuegungen dieses Restaurants (Ereignisse,
  // Loeschregister), und ein Loeschweg mit gesperrtem Kundeneintrag verklemmte sich mit diesem Befehl.
  const before = await tx.execute<TenantRow>(sql`
    select area_code, phone, transfer_phone from tenants where id = ${TENANT} for no key update
  `);
  const current = before.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (current === undefined)
    throw new Error('setTenantAreaCode: Restaurant im Tenant-Kontext nicht lesbar');
  if (current.area_code === data.area_code) return { ok: true, changed: false, ...NOTHING };
  // Unter der neuen Vorwahl kann eine als Ortsnummer gespeicherte Hauptnummer zur zweiten Nummer zum Durchstellen
  // werden (Nachtrag ADR 0013); dann bleibt alles, wie es ist.
  if (isSameNumber(current.phone, current.transfer_phone, data.area_code)) {
    return { ok: false, error: 'same_as_main_phone' };
  }

  const upd = await tx.execute(sql`
    update tenants set area_code = ${data.area_code} where id = ${TENANT}
  `);
  assertAffected(upd, 'setTenantAreaCode: Restaurant trotz Zeilensperre ohne Wirkung');

  const rule: PhoneKeyRule = { areaCode: data.area_code };
  const plan = planCustomers(await selectCustomers(tx), rule);
  await mergeInto(tx, plan.merges);
  const loserIds = [...plan.merges.values()].flat();
  await eraseMergedCustomers(tx, loserIds, { actor: data.actor, now: deps.now() });
  const counts: AreaCodeRekeyCounts = {
    customers_rekeyed: await rekeyCustomers(tx, plan.keep),
    orders_rekeyed: await rekeyOrderDetails(tx, rule),
    customers_merged: loserIds.length,
  };
  await rekeyCallbackTickets(tx, rule);

  const event = await appendOrderEvent(tx, {
    type: 'tenant.area_code_changed',
    actor: data.actor,
    payload: TenantAreaCodeChangedPayloadSchema.parse({
      area_code_set: data.area_code !== null,
      ...counts,
    }),
  });
  assertRecorded(
    event,
    'setTenantAreaCode: tenant.area_code_changed wurde nicht neu aufgezeichnet',
  );
  return { ok: true, changed: true, ...counts };
}
