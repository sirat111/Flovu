import { randomUUID } from 'node:crypto';
import { pgError, sql } from '@fluvo/db';
import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_CUSTOMER_AUDIT_ACTIONS,
  type OperatorAuditEntry,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Beginn und Ende des Zugriffs auf den Betrieb eines Kunden stehen im Protokoll des Betreiber-Bereichs (ADR 0075
// Punkt 4, Nachtrag zu ADR 0071): Konto, Kennung des Restaurants und Zeit, nie Gästedaten. Die Kennung ist Pflicht,
// wie bei Vertrag und Rechnungsdaten. Geprüft als Laufzeitrolle `fluvo_operator` über `withOperator`; den Katalog
// liest die Eigentümer-Rolle.

const ACCESS_ACTIONS = ['operator.customer_access_started', 'operator.customer_access_ended'];

async function newAccount(operator: DbClient): Promise<string> {
  const id = randomUUID();
  await operator.query(
    `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
     values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
    [id, `op.${randomUUID().slice(0, 8)}`],
  );
  return id;
}

// Am Helfer vorbei, damit allein die Datenbank entscheidet; Werte als Parameter, kein zusammengesetztes SQL.
const insertRaw = (action: string, accountId: string, customerTenantId: string | null) =>
  withOperator((tx) =>
    tx.execute(
      sql`insert into operator_audit_log (action, account_id, via, customer_tenant_id)
          values (${action}, ${accountId}, 'web', ${customerTenantId})`,
    ),
  );

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return pgError(error);
  }
  return null;
}

async function checkDefinitions(migrator: DbClient): Promise<string[]> {
  const result = await migrator.query<{ def: string }>(
    `select pg_get_constraintdef(c.oid) as def
       from pg_constraint c
      where c.conrelid = 'public.operator_audit_log'::regclass and c.contype = 'c'`,
  );
  return result.rows.map((row) => row.def);
}

const namesIn = (definition: string): string[] =>
  [...new Set([...definition.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? ''))].sort();

describe('operator_audit_log for access to a customer', () => {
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

  it.each(ACCESS_ACTIONS)('accepts %s with a customer and reads it back', async (action) => {
    const customer = randomUUID();
    await insertRaw(action, accountId, customer);
    const read = await withOperator((tx) =>
      tx.execute(
        sql`select action, customer_tenant_id from operator_audit_log
             where account_id = ${accountId} and customer_tenant_id = ${customer}`,
      ),
    );
    expect(read.rows).toEqual([{ action, customer_tenant_id: customer }]);
  });

  // Die Handlung selbst steht in der Liste; abgewiesen wird nur, weil die Kennung fehlt. Deshalb die Regel benannt
  // und nicht nur SQLSTATE 23514, den auch eine unbekannte Handlung auslöst.
  it.each(ACCESS_ACTIONS)('refuses %s without a customer by the customer rule', async (action) => {
    expect(await failureOf(() => insertRaw(action, accountId, null))).toEqual({
      code: '23514',
      constraint: 'operator_audit_log_customer_ck',
    });
  });

  it.each(ACCESS_ACTIONS)(
    'writes %s through the helper with account and customer',
    async (action) => {
      const helperAccount = await newAccount(operator);
      const customerTenantId = randomUUID();
      // Fehlt die Handlung in der Liste des Schemas, gibt es keinen gültigen Eintrag, den der Helfer schreiben könnte.
      expect(OPERATOR_CUSTOMER_AUDIT_ACTIONS).toContain(action);
      // Das Ende nennt seinen Grund (ADR 0075 Punkt 4, Migration 0072), der Beginn nie.
      const entry: OperatorAuditEntry | undefined =
        action === 'operator.customer_access_started'
          ? { action, accountId: helperAccount, customerTenantId, via: 'web' }
          : action === 'operator.customer_access_ended'
            ? { action, accountId: helperAccount, customerTenantId, endReason: 'left', via: 'web' }
            : undefined;
      expect(entry).toBeDefined();
      if (entry === undefined) return;
      await withOperator((tx) => appendOperatorAudit(tx, entry));
      const read = await withOperator((tx) =>
        tx.execute(
          sql`select action, customer_tenant_id from operator_audit_log where account_id = ${helperAccount}`,
        ),
      );
      expect(read.rows).toEqual([{ action, customer_tenant_id: customerTenantId }]);
    },
  );

  it('lists both handlings in the action rule of the database', async () => {
    const actionRule = (await checkDefinitions(migrator)).find((def) =>
      def.includes('operator.signed_in'),
    );
    expect(namesIn(actionRule ?? '')).toEqual(expect.arrayContaining(ACCESS_ACTIONS));
  });

  // Eine Definition der Liste: Die Regel für die Kunden-Kennung nennt genau die Kunden-Handlungen des Schemas.
  it('requires the customer for exactly the customer actions of the schema', async () => {
    const customerRule = (await checkDefinitions(migrator)).find((def) =>
      def.includes('customer_tenant_id'),
    );
    expect(namesIn(customerRule ?? '')).toEqual([...OPERATOR_CUSTOMER_AUDIT_ACTIONS].sort());
    expect(OPERATOR_AUDIT_ACTIONS).toEqual(expect.arrayContaining(ACCESS_ACTIONS));
  });
});
