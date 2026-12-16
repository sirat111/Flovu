import { randomUUID } from 'node:crypto';
import { limitOperatorPool, saveBillingDetails, sql, withOperator } from '@fluvo/db/operator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingDetails, newCustomer } from './helpers/billing-details.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';

// Der Kunde gilt nur für die Transaktion, die ihn setzt (ADR 0069, Nachtrag 2026-12-16 Punkt 3): Der Pool gibt dieselbe
// Verbindung danach weiter, und die nächste Transaktion darf keinen Kunden vorfinden. Der Pool hält hier genau eine
// Verbindung, damit jede Transaktion sicher auf derselben läuft.

interface Context {
  readonly pid: number;
  readonly customer: string | null;
  readonly restaurant: string | null;
}

const context = async (): Promise<Context | undefined> =>
  (
    await withOperator((tx) =>
      tx.execute<Context>(
        sql`select pg_backend_pid() as pid,
                   nullif(current_setting('app.operator_customer_id', true), '') as customer,
                   nullif(current_setting('app.tenant_id', true), '') as restaurant`,
      ),
    )
  ).rows[0];

describe('the customer of a save', () => {
  let migrator: DbClient;
  let accountId: string;

  beforeAll(async () => {
    limitOperatorPool(1);
    migrator = await connectMigrator();
    accountId = randomUUID();
    await withOperator((tx) =>
      tx.execute(
        sql`insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
            values (${accountId}, ${`op.${accountId.slice(0, 8)}`}, 'scrypt$probe', 'v1$probe', now())`,
      ),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const save = (tenantId: string, expectedVersion: number | null) =>
    saveBillingDetails({ accountId, tenantId, expectedVersion, details: billingDetails() });

  it('is gone on the same connection after a successful save', async () => {
    const before = await context();
    const result = await save(await newCustomer(migrator), null);
    expect(result.ok).toBe(true);
    expect(await context()).toEqual({ pid: before?.pid, customer: null, restaurant: null });
  });

  it('is gone after a conflict and after an unknown customer', async () => {
    expect(await save(await newCustomer(migrator), 1)).toEqual({ ok: false, error: 'conflict' });
    expect(await context()).toMatchObject({ customer: null, restaurant: null });
    expect(await save(randomUUID(), null)).toEqual({ ok: false, error: 'unknown_customer' });
    expect(await context()).toMatchObject({ customer: null, restaurant: null });
  });

  it('is the own one of each save on the shared connection', async () => {
    const a = await newCustomer(migrator);
    const b = await newCustomer(migrator);
    expect((await save(a, null)).ok).toBe(true);
    expect((await save(b, null)).ok).toBe(true);
    const stored = await withOperator((tx) =>
      tx.execute<{ n: number }>(
        sql`select count(*)::int as n from operator_billing_details where tenant_id in (${a}, ${b})`,
      ),
    );
    expect(stored.rows).toEqual([{ n: 2 }]);
  });

  // `withOperator` selbst setzt nie einen Kunden: Schreiben ohne die benannte Funktion scheitert an der Policy.
  it('is not set by withOperator, so a write past the save function fails', async () => {
    const customer = await newCustomer(migrator);
    await expect(
      withOperator((tx) =>
        tx.execute(
          sql`insert into operator_billing_details (tenant_id, company_name) values (${customer}, 'Daneben (erfunden)')`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: expect.stringMatching(/^(42704|22P02)$/) } });
  });
});
