import { describe, expect, it } from 'vitest';
import { tenantBindingOf } from './helpers/tenant-bound-sql.js';

// Die Pruefung der Tenant-Bindung im SQL-Text muss selbst stimmen: ungebundene Lesestellen finden,
// gebundene durchlassen. Sonst bewiesen die Tests der Lesewege nichts.

const TENANT_TABLES: ReadonlySet<string> = new Set([
  'orders',
  'order_customer_details',
  'order_events',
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
});
