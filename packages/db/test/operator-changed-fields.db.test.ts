import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import { OPERATOR_AUDIT_ACTIONS, OPERATOR_CUSTOMER_AUDIT_ACTIONS } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BILLING_FIELDS } from './helpers/billing-details.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// `operator_audit_log.changed_fields` (ADR 0071, Nachtrag 2026-12-16): Die Änderung der Rechnungsdaten nennt die Namen
// der geänderten Felder, jede andere Handlung nennt keine. Die Datenbank hält das selbst, auch gegen die Fälle, in denen
// ein CHECK mit NULL durchrutschte: leere Liste, NULL als Eintrag, verschachtelte Liste. Alles ist erfunden.

const BILLING_ACTION = 'operator.billing_details_changed';
const UNKNOWN_LOGIN = 'operator.sign_in_unknown_login';

describe('changed_fields in the audit log', () => {
  let migrator: DbClient;
  let operator: DbClient;
  let accountId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
    accountId = randomUUID();
    await operator.query(
      `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
       values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
      [accountId, `op.${accountId.slice(0, 8)}`],
    );
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  const customerActions: readonly string[] = OPERATOR_CUSTOMER_AUDIT_ACTIONS;

  // Konto und Kunde so, wie die Handlung sie verlangt; damit entscheidet allein `changed_fields`.
  const append = (action: string, changedFields: unknown) =>
    operator.query(
      `insert into operator_audit_log (action, account_id, via, customer_tenant_id, changed_fields)
       values ($1, $2, 'web', $3, $4::text[])`,
      [
        action,
        action === UNKNOWN_LOGIN ? null : accountId,
        customerActions.includes(action) ? randomUUID() : null,
        changedFields,
      ],
    );

  async function expectRefused(attempt: Promise<unknown>): Promise<void> {
    const error: unknown = await attempt.then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(pgError(error)).toEqual({
      code: '23514',
      constraint: expect.stringContaining('changed_fields'),
    });
  }

  it.each(BILLING_FIELDS)('accepts the field %s', async (field) => {
    await expect(append(BILLING_ACTION, [field])).resolves.toMatchObject({ rowCount: 1 });
  });

  it('accepts all fields at once', async () => {
    await expect(append(BILLING_ACTION, [...BILLING_FIELDS])).resolves.toMatchObject({
      rowCount: 1,
    });
  });

  it.each<[string, unknown]>([
    ['no list', null],
    ['an empty list', []],
    ['an empty entry', [null]],
    ['an empty entry next to a known name', ['city', null]],
    ['an unknown name', ['iban']],
    ['a known and an unknown name', ['city', 'iban']],
    ['an empty name', ['']],
    ['the customer id', ['tenant_id']],
    ['the version', ['version']],
    [
      'a nested list',
      [
        ['city', 'street'],
        ['country', 'vat_id'],
      ],
    ],
    ['a nested list with one row', [['city']]],
    // Als Text, weil der Treiber jede Liste bei 1 beginnen lässt; `changed_fields[1]` wäre hier leer.
    ['a list that does not start at 1', '[2:3]={city,street}'],
    ['a list that starts at 0', '[0:1]={city,street}'],
    ['more entries than there are fields', [...BILLING_FIELDS, 'city']],
  ])('refuses %s for the billing details (SQLSTATE 23514)', async (_label, changedFields) => {
    await expectRefused(append(BILLING_ACTION, changedFields));
  });

  const OTHER_ACTIONS = OPERATOR_AUDIT_ACTIONS.filter((action) => action !== BILLING_ACTION);

  it.each(OTHER_ACTIONS)('refuses changed fields for %s (SQLSTATE 23514)', async (action) => {
    await expectRefused(append(action, ['city']));
    await expectRefused(append(action, []));
  });

  // Gegenprobe zum Fall darüber: Ohne Feldnamen ist derselbe Eintrag erlaubt.
  it.each(OTHER_ACTIONS)('accepts %s without changed fields', async (action) => {
    await expect(append(action, null)).resolves.toMatchObject({ rowCount: 1 });
  });

  it('keeps the two rules as separate, validated checks', async () => {
    const result = await migrator.query<{ conname: string; convalidated: boolean }>(
      `select conname, convalidated from pg_constraint
        where conrelid = 'public.operator_audit_log'::regclass and contype = 'c'
          and pg_get_constraintdef(oid) like '%changed_fields%'`,
    );
    expect(result.rows).toHaveLength(2);
    expect(result.rows.filter((row) => !row.convalidated)).toEqual([]);
  });

  describe('through the audit helper', () => {
    const entry = (changedFields?: unknown): unknown => ({
      action: BILLING_ACTION,
      accountId,
      customerTenantId: randomUUID(),
      via: 'web',
      ...(changedFields === undefined ? {} : { changedFields }),
    });
    const lines = async (): Promise<number> => {
      const result = await operator.query<{ n: number }>(
        'select count(*)::int as n from operator_audit_log where account_id = $1',
        [accountId],
      );
      return result.rows[0]?.n ?? -1;
    };
    const appendUnchecked = (value: unknown) =>
      // Cast begründet: Der Fall umgeht den Typ absichtlich, die Laufzeitprüfung des Helfers ist der Prüfling.
      withOperator((tx) =>
        appendOperatorAudit(tx, value as Parameters<typeof appendOperatorAudit>[1]),
      );

    it('stores the names', async () => {
      const value = entry(['city', 'street']);
      await appendUnchecked(value);
      const stored = await operator.query<{ changed_fields: string[] | null }>(
        'select changed_fields from operator_audit_log where account_id = $1 order by seq desc limit 1',
        [accountId],
      );
      expect(stored.rows).toEqual([{ changed_fields: ['city', 'street'] }]);
    });

    // Doppelte Namen weist nur das Schema ab; die Datenbank nähme sie an.
    it.each<[string, unknown]>([
      ['no list', undefined],
      ['an empty list', []],
      ['a name twice', ['city', 'city']],
      ['an unknown name', ['iban']],
    ])('refuses %s before anything is written', async (_label, changedFields) => {
      const before = await lines();
      const error: unknown = await appendUnchecked(entry(changedFields)).then(
        () => undefined,
        (failure: unknown) => failure,
      );
      expect(error).toMatchObject({ name: expect.stringContaining('ZodError') });
      expect(await lines()).toBe(before);
    });
  });
});
