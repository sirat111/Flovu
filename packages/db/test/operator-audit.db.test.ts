import { randomUUID } from 'node:crypto';
import { pgError, sql } from '@fluvo/db';
import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import type { OperatorAuditEntry } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { operatorAuditLog } from '../src/schema/index.js';
import { closeQuietly, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Das Protokoll des Betreiber-Bereichs ist nur anfügbar (ADR 0069 A). `fluvo_operator` darf darin nur Handlung, Konto
// und Weg einfügen; laufende Nummer und Zeitpunkt setzt die Datenbank. Die Handlung kommt aus einer festen Liste, das
// Konto fehlt genau bei einem unbekannten Namen (ADR 0071 Punkt 6). Der Helfer prüft den Eintrag an der Grenze, die
// Datenbank noch einmal.

async function newAccount(operator: DbClient): Promise<string> {
  const id = randomUUID();
  await operator.query(
    `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
     values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
    [id, `op.${randomUUID().slice(0, 8)}`],
  );
  return id;
}

async function rowsOf(accountId: string) {
  const result = await withOperator((tx) =>
    tx.execute(
      sql`select action, via from operator_audit_log where account_id = ${accountId} order by seq`,
    ),
  );
  return result.rows;
}

describe('appendOperatorAudit', () => {
  let operator: DbClient;

  beforeAll(async () => {
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
  });

  it('appends one entry whose number and time come from the database', async () => {
    const accountId = await newAccount(operator);
    const before = await withOperator((tx) => tx.execute(sql`select now() as at`));
    await withOperator((tx) =>
      appendOperatorAudit(tx, { action: 'operator.signed_in', accountId, via: 'web' }),
    );
    const result = await withOperator((tx) =>
      tx.execute(
        sql`select action, via, seq > 0 as numbered, occurred_at >= ${before.rows[0]?.['at']} as timed
              from operator_audit_log where account_id = ${accountId}`,
      ),
    );
    expect(result.rows).toEqual([
      { action: 'operator.signed_in', via: 'web', numbered: true, timed: true },
    ]);
  });

  it('appends an unknown login without an account', async () => {
    const before = await withOperator((tx) =>
      tx.execute(sql`select coalesce(max(seq), 0) as seq from operator_audit_log`),
    );
    await withOperator((tx) =>
      appendOperatorAudit(tx, {
        action: 'operator.sign_in_unknown_login',
        accountId: null,
        via: 'web',
      }),
    );
    const result = await withOperator((tx) =>
      tx.execute(
        sql`select count(*)::int as n from operator_audit_log
             where seq > ${before.rows[0]?.['seq']} and action = 'operator.sign_in_unknown_login'
               and account_id is null`,
      ),
    );
    expect(Number(result.rows[0]?.['n'])).toBeGreaterThanOrEqual(1);
  });

  it('appends a contract change with the customer it concerns', async () => {
    const accountId = await newAccount(operator);
    const customerTenantId = randomUUID();
    await withOperator((tx) =>
      appendOperatorAudit(tx, {
        action: 'operator.contract_versioned',
        accountId,
        customerTenantId,
        via: 'web',
      }),
    );
    const result = await withOperator((tx) =>
      tx.execute(
        sql`select action, customer_tenant_id from operator_audit_log where account_id = ${accountId}`,
      ),
    );
    expect(result.rows).toEqual([
      { action: 'operator.contract_versioned', customer_tenant_id: customerTenantId },
    ]);
  });

  // Der Typ lässt nur geprüfte Einträge zu; hier wird er absichtlich umgangen, wie es ein Aufrufer mit einem Cast
  // könnte. Der Helfer prüft an der Grenze trotzdem und schreibt nichts.
  it.each([
    ['a name outside the list', { action: 'probe.0f3a9c', via: 'web' }],
    ['an unknown way', { action: 'operator.signed_in', via: 'api' }],
    [
      'an unknown login that names an account',
      { action: 'operator.sign_in_unknown_login', via: 'web' },
    ],
    ['a contract change without a customer', { action: 'operator.contract_versioned', via: 'web' }],
  ])('refuses %s and writes nothing', async (_label, partial) => {
    const accountId = await newAccount(operator);
    // Absichtlich am Typ vorbei: belegt die Prüfung zur Laufzeit.
    const forged = { ...partial, accountId } as unknown as OperatorAuditEntry;
    await expect(withOperator((tx) => appendOperatorAudit(tx, forged))).rejects.toThrow();
    expect(await rowsOf(accountId)).toEqual([]);
  });

  // Gegenprobe: Der Insert des Query-Builders schreibt jede Spalte in die Zielliste (mit `default` für die nicht
  // gesetzten) und braucht dafür INSERT auf allen. Deshalb gibt es den Helfer.
  it('is needed because the query builder insert is refused (SQLSTATE 42501)', async () => {
    const accountId = await newAccount(operator);
    let code: string | undefined;
    try {
      await withOperator((tx) =>
        tx.insert(operatorAuditLog).values({ action: 'operator.signed_in', accountId, via: 'web' }),
      );
    } catch (error) {
      code = pgError(error).code;
    }
    expect(code).toBe('42501');
  });
});
