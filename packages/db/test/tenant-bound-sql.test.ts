import { describe, expect, it } from 'vitest';
import { tenantBindingOf } from './helpers/tenant-bound-sql.js';

// Die Pruefung der Tenant-Bindung im SQL-Text muss selbst stimmen: ungebundene Lesestellen finden,
// gebundene durchlassen. Sonst bewiesen die Tests der Lesewege nichts.
//
// Gebunden ist eine Lesestelle `<tabelle> <alias>` nur durch einen Gleichheitsvergleich
// `<alias>.tenant_id = …` mit dem Tenant der Sitzung oder mit `tenant_id` einer Lesestelle, die selbst
// (transitiv) an den Tenant der Sitzung gebunden ist. Blosses Vorkommen der Spalte bindet nicht.

const TENANT_TABLES: ReadonlySet<string> = new Set([
  'orders',
  'order_customer_details',
  'order_events',
  'menus',
  'menu_items',
  'menu_item_variants',
  'opening_hours',
  'closures',
]);
const TENANT = "current_setting('app.tenant_id')::uuid";

function unbound(statement: string): readonly string[] {
  return tenantBindingOf(statement, TENANT_TABLES).unbound.map(
    (read) => `${read.table} ${read.alias}`,
  );
}

describe('tenantBindingOf', () => {
  it('finds a join that is only bound by the order id', () => {
    expect(
      unbound(`select o.id from orders o
                 left join order_customer_details d on d.order_id = o.id
                where o.tenant_id = ${TENANT}`),
    ).toEqual(['order_customer_details d']);
  });

  it('accepts joins bound to the tenant of the order', () => {
    expect(
      unbound(`select o.id from orders o
                 left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
                where o.tenant_id = ${TENANT}`),
    ).toEqual([]);
  });

  it('does not lose a join that follows a table without tenant', () => {
    expect(unbound(`select o.id from latest join orders o on o.id = latest.order_id`)).toEqual([
      'orders o',
    ]);
  });

  it('needs one binding per read when an alias is used twice', () => {
    const statement = (secondBound: boolean) => `
      with c as (select e.order_id from order_events e where e.tenant_id = ${TENANT})
      select o.id from orders o
        left join lateral (select 1 from order_events e
                            where e.order_id = o.id${secondBound ? ' and e.tenant_id = o.tenant_id' : ''}) ev on true
       where o.tenant_id = ${TENANT}`;
    expect(unbound(statement(false))).toEqual(['order_events e', 'order_events e']);
    expect(unbound(statement(true))).toEqual([]);
  });

  it('checks an unaliased table by its bare tenant_id', () => {
    expect(unbound(`select status from orders where id = $1 for update`)).toEqual([
      'orders orders',
    ]);
    expect(
      unbound(`select status from orders where tenant_id = ${TENANT} and id = $1 for update`),
    ).toEqual([]);
  });

  it('ignores tables without tenant_id', () => {
    expect(unbound(`select timezone from tenants where id = ${TENANT}`)).toEqual([]);
  });

  // Zwei Tabellen, die nur aneinander haengen, bleiben beide fremd: Faellt RLS aus, liefert die Abfrage
  // die Variante eines anderen Restaurants samt dessen Artikel.
  it('rejects a join chain that never reaches the tenant of the session', () => {
    expect(
      unbound(`select v.id, i.name from menu_item_variants v
                 join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
                where v.id = $1`),
    ).toEqual(['menu_item_variants v', 'menu_items i']);
  });

  it('binds a join chain transitively once one link is bound to the session', () => {
    expect(
      unbound(`select v.id, i.name from menu_item_variants v
                 join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
                where v.id = $1 and v.tenant_id = ${TENANT}`),
    ).toEqual([]);
  });

  it('rejects two reads that only bind each other in a cycle', () => {
    expect(
      unbound(`select o.id from orders o
                 join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
                where o.tenant_id = d.tenant_id`),
    ).toEqual(['orders o', 'order_customer_details d']);
  });

  // Die Reihenfolge im Text darf keine Rolle spielen: Der Anker steht ganz hinten, die Bindung muss
  // von dort ueber zwei Glieder zurueck bis zum ersten Alias reichen.
  it('binds a chain over three aliases whose anchor comes last', () => {
    const statement = (anchored: boolean) => `
      select o.id from orders o
        join order_customer_details d on d.order_id = o.id and o.tenant_id = d.tenant_id
        join order_events e on e.order_id = o.id and d.tenant_id = e.tenant_id
       where o.id = $1${anchored ? ` and e.tenant_id = ${TENANT}` : ''}`;
    expect(unbound(statement(false))).toEqual([
      'orders o',
      'order_customer_details d',
      'order_events e',
    ]);
    expect(unbound(statement(true))).toEqual([]);
  });

  // Eine Spalte `tenant_id`, die nur erwaehnt oder mit einem Wert aus dem Request verglichen wird,
  // trennt die Restaurants nicht.
  it.each([
    ['compared with a request parameter', `select status from orders where tenant_id = $1`],
    ['only checked for null', `select status from orders where tenant_id is not null and id = $1`],
    ['used in a list', `select status from orders where tenant_id in ($1, $2) and id = $3`],
    ['only selected', `select tenant_id, status from orders where id = $1`],
    ['compared with not equal', `select status from orders where tenant_id <> ${TENANT}`],
    ['compared with bang equal', `select status from orders where tenant_id != ${TENANT}`],
  ])('does not count a bare tenant_id %s as binding', (_, statement) => {
    expect(unbound(statement)).toEqual(['orders orders']);
  });

  it('does not count an aliased tenant_id compared with a request parameter as binding', () => {
    expect(unbound(`select o.id from orders o where o.tenant_id = $1`)).toEqual(['orders o']);
    expect(unbound(`select o.id from orders o where $1 = o.tenant_id`)).toEqual(['orders o']);
  });

  it('accepts the quoted form drizzle renders', () => {
    expect(
      unbound(
        `select "orders"."id" from "orders" where "orders"."tenant_id" = ${TENANT} and "orders"."id" = $1`,
      ),
    ).toEqual([]);
    expect(unbound(`select "orders"."id" from "orders" where "orders"."tenant_id" = $1`)).toEqual([
      'orders orders',
    ]);
  });

  it('accepts the session tenant on the left side of the comparison', () => {
    expect(unbound(`select o.id from orders o where ${TENANT} = o.tenant_id`)).toEqual([]);
    expect(unbound(`select status from orders where ${TENANT} = tenant_id`)).toEqual([]);
  });

  it('accepts a comparison without or with extra whitespace around the equals sign', () => {
    expect(unbound(`select o.id from orders o where o.tenant_id=${TENANT}`)).toEqual([]);
    expect(unbound(`select o.id from orders o where o.tenant_id \n   =\t ${TENANT}`)).toEqual([]);
    expect(unbound(`select o.id from orders o where o.tenant_id=$1`)).toEqual(['orders o']);
  });

  it('checks an unaliased table that is followed by an aliased join', () => {
    expect(
      unbound(`select weekday from opening_hours
                 join menus m on m.tenant_id = ${TENANT}
                where archived_at is null`),
    ).toEqual(['opening_hours opening_hours']);
    expect(
      unbound(`select weekday from opening_hours
                 join menus m on m.tenant_id = opening_hours.tenant_id
                where archived_at is null`),
    ).toEqual(['opening_hours opening_hours', 'menus m']);
    expect(
      unbound(`select weekday from opening_hours
                 join menus m on m.tenant_id = opening_hours.tenant_id
                where archived_at is null and m.tenant_id = ${TENANT}`),
    ).toEqual([]);
  });

  it('does not let a bare tenant_id anchor another read', () => {
    // In der Unterabfrage meint das blanke `tenant_id` die innere Tabelle: `e.tenant_id = e.tenant_id`.
    expect(
      unbound(`select 1 from orders where orders.tenant_id = ${TENANT}
                 and exists (select 1 from order_events e where e.tenant_id = tenant_id)`),
    ).toEqual(['order_events e']);
    expect(
      unbound(`select 1 from opening_hours where tenant_id = ${TENANT}
                 and exists (select 1 from closures c where c.tenant_id = tenant_id)`),
    ).toEqual(['closures c']);
  });

  it('ignores a comparison that only stands in a comment', () => {
    expect(
      unbound(`select o.id from orders o
                -- o.tenant_id = ${TENANT}
                where o.id = $1`),
    ).toEqual(['orders o']);
    expect(
      unbound(`select o.id from orders o where o.id = $1 /* and o.tenant_id = ${TENANT} */`),
    ).toEqual(['orders o']);
  });
});
