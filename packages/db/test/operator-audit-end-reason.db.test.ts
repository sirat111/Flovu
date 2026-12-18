import { randomUUID } from 'node:crypto';
import { pgError, sql } from '@fluvo/db';
import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import { CUSTOMER_ACCESS_END_REASONS } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Der Grund des Endes eines Zugriffs auf den Betrieb eines Kunden steht dauerhaft im Betreiber-Protokoll (ADR 0075
// Punkt 4, Migration 0070): Spalte `end_reason`, nur beim Ende und nur aus der festen Liste des Schemas. Leer bleibt
// sie bei allen Zeilen von vorher; das Protokoll bleibt nur anfuegbar. Geprueft als Laufzeitrolle `fluvo_operator`;
// den Katalog liest die Eigentuemer-Rolle.

const ENDED = 'operator.customer_access_ended';
const STARTED = 'operator.customer_access_started';

async function newAccount(operator: DbClient): Promise<string> {
  const id = randomUUID();
  await operator.query(
    `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
     values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
    [id, `op.${randomUUID().slice(0, 8)}`],
  );
  return id;
}

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return pgError(error);
  }
  return null;
}

describe('operator_audit_log.end_reason', () => {
  let operator: DbClient;
  let migrator: DbClient;
  let accountId: string;

  beforeAll(async () => {
    operator = await connectOperator();
    migrator = await connectMigrator();
    accountId = await newAccount(operator);
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  // Am Helfer vorbei, damit allein die Datenbank entscheidet; Werte als Parameter.
  const insertRaw = (action: string, customer: string | null, endReason: string | null) =>
    operator.query(
      `insert into operator_audit_log (action, account_id, via, customer_tenant_id, end_reason)
       values ($1, $2, 'web', $3, $4)`,
      [action, accountId, customer, endReason],
    );

  const reasonsOf = async (customer: string) =>
    (
      await operator.query<{ action: string; end_reason: string | null }>(
        `select action, end_reason from operator_audit_log
          where account_id = $1 and customer_tenant_id = $2 order by seq`,
        [accountId, customer],
      )
    ).rows;

  it('is a text column that may stay empty', async () => {
    const result = await migrator.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'operator_audit_log' and column_name = 'end_reason'`,
    );
    expect(result.rows).toEqual([{ data_type: 'text', is_nullable: 'YES' }]);
  });

  it.each(CUSTOMER_ACCESS_END_REASONS)(
    'accepts an end with the reason %s and reads it back',
    async (reason) => {
      const customer = randomUUID();
      await insertRaw(ENDED, customer, reason);
      expect(await reasonsOf(customer)).toEqual([{ action: ENDED, end_reason: reason }]);
    },
  );

  // Zeilen von vor der Migration haben keinen Grund und bleiben gueltig.
  it('still accepts an end without a reason', async () => {
    const customer = randomUUID();
    await insertRaw(ENDED, customer, null);
    expect(await reasonsOf(customer)).toEqual([{ action: ENDED, end_reason: null }]);
  });

  it.each([
    ['the start of an access', STARTED, randomUUID()],
    ['a contract', 'operator.contract_versioned', randomUUID()],
    ['a sign-in', 'operator.signed_in', null],
  ])('refuses a reason at %s by the reason rule', async (_label, action, customer) => {
    expect(await failureOf(() => insertRaw(action, customer, 'left'))).toEqual({
      code: '23514',
      constraint: 'operator_audit_log_end_reason_ck',
    });
  });

  it.each(['logged_out', 'Left', '', 'left '])(
    'refuses the unknown reason %j by the value rule',
    async (reason) => {
      expect(await failureOf(() => insertRaw(ENDED, randomUUID(), reason))).toEqual({
        code: '23514',
        constraint: 'operator_audit_log_end_reason_values_ck',
      });
    },
  );

  // Eine Definition der Liste: Der CHECK nennt genau die Gruende des Schemas.
  it('checks exactly the reasons of the schema', async () => {
    const result = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
        where c.conrelid = 'public.operator_audit_log'::regclass and c.contype = 'c'
          and c.conname = 'operator_audit_log_end_reason_values_ck'`,
    );
    expect(result.rows).toHaveLength(1);
    const listed = [...(result.rows[0]?.def ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...new Set(listed)].sort()).toEqual([...CUSTOMER_ACCESS_END_REASONS].sort());
  });

  it('writes the reason of an end through the helper', async () => {
    const helperAccount = await newAccount(operator);
    const customer = randomUUID();
    await withOperator((tx) =>
      appendOperatorAudit(tx, {
        action: ENDED,
        accountId: helperAccount,
        customerTenantId: customer,
        endReason: 'operator_session_ended',
        via: 'web',
      }),
    );
    await withOperator((tx) =>
      appendOperatorAudit(tx, {
        action: STARTED,
        accountId: helperAccount,
        customerTenantId: customer,
        via: 'web',
      }),
    );
    const read = await withOperator((tx) =>
      tx.execute(
        sql`select action, end_reason from operator_audit_log where account_id = ${helperAccount} order by seq`,
      ),
    );
    expect(read.rows).toEqual([
      { action: ENDED, end_reason: 'operator_session_ended' },
      { action: STARTED, end_reason: null },
    ]);
  });

  it('stays append-only: the reason cannot be changed, the row not deleted', async () => {
    const customer = randomUUID();
    await insertRaw(ENDED, customer, 'expired');
    await expect(
      operator.query(
        `update operator_audit_log set end_reason = 'left' where customer_tenant_id = $1`,
        [customer],
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      operator.query(`delete from operator_audit_log where customer_tenant_id = $1`, [customer]),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await reasonsOf(customer)).toEqual([{ action: ENDED, end_reason: 'expired' }]);
  });
});
