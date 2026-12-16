import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import * as operatorEntry from '@fluvo/db/operator';
import { readBillingDetails, saveBillingDetails, sql, withOperator } from '@fluvo/db/operator';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BILLING_FIELDS,
  billingDetails,
  type CompleteBillingDetails,
  insertBilling,
  newCustomer,
  onlyCompany,
  storedBilling,
} from './helpers/billing-details.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Lesen und Speichern der Rechnungsdaten über `@fluvo/db/operator` (ADR 0069, Nachtrag 2026-12-16 Punkt 3; ADR 0071,
// Nachtrag 2026-12-16). Gespeichert wird nur mit dem erwarteten Stand; jede Änderung schreibt in derselben Transaktion
// genau eine Protokollzeile mit Konto, Kunde und Feldnamen, nie mit Inhalten. Die Funktion nimmt den Kunden einmal
// entgegen. Firmen, Personen und Nummern sind erfunden.

// Wartet, bis eine Verbindung an der von `holder` gehaltenen Sperre hängt; ohne feste Wartezeit.
const LOCK_WAIT_LIMIT_MS = 10_000;
async function untilBlockedBy(observer: DbClient, holder: number): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  while (Date.now() < deadline) {
    const waiting = await observer.query(
      `select 1 from pg_locks l where not l.granted and $1 = any(pg_blocking_pids(l.pid))`,
      [holder],
    );
    if ((waiting.rowCount ?? 0) > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('test setup: the second save never waited for the first');
}

describe('billing details through the operator access', () => {
  let migrator: DbClient;
  // Die dritte und letzte Verbindung, die die Rolle neben dem Pool haben darf.
  let operator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  async function newAccount(): Promise<string> {
    const id = randomUUID();
    await operator.query(
      `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
       values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
      [id, `op.${id.slice(0, 8)}`],
    );
    return id;
  }

  const read = (tenantId: string) => withOperator((tx) => readBillingDetails(tx, tenantId));

  async function versionOf(tenantId: string): Promise<number> {
    const [row] = await storedBilling(operator, [tenantId]);
    if (row === undefined) throw new Error('test setup: no billing details stored');
    return row.version;
  }

  // Erstes Anlegen, das gelingen muss.
  async function create(
    tenantId: string,
    details: CompleteBillingDetails = billingDetails(),
  ): Promise<string> {
    const accountId = await newAccount();
    const result = await saveBillingDetails({
      accountId,
      tenantId,
      expectedVersion: null,
      details,
    });
    expect(result).toEqual({ ok: true, version: await versionOf(tenantId) });
    return accountId;
  }

  async function auditOf(accountId: string) {
    const result = await operator.query<{
      action: string;
      via: string;
      customer_tenant_id: string | null;
      changed_fields: string[] | null;
    }>(
      `select action, via, customer_tenant_id, changed_fields from operator_audit_log
        where account_id = $1 order by seq`,
      [accountId],
    );
    return result.rows.map((row) => ({
      ...row,
      changed_fields: row.changed_fields === null ? null : [...row.changed_fields].sort(),
    }));
  }

  const changeLine = (tenantId: string, fields: readonly string[]) => ({
    action: 'operator.billing_details_changed',
    via: 'web',
    customer_tenant_id: tenantId,
    changed_fields: [...fields].sort(),
  });

  // Die Funktion, die den Kunden setzt, bleibt intern; nach aussen gibt es nur benanntes Lesen und Speichern.
  it('offers only the named read and save functions, not the bound transaction itself', () => {
    const names = Object.keys(operatorEntry);
    expect(names).toEqual(expect.arrayContaining(['readBillingDetails', 'saveBillingDetails']));
    expect(names.filter((name) => name.startsWith('with'))).toEqual(['withOperator']);
  });

  describe('reading', () => {
    it('tells a known customer without data from an unknown one', async () => {
      const customer = await newCustomer(migrator);
      expect(await read(customer)).toEqual({ state: 'empty', tenant_id: customer });
      expect(await read(randomUUID())).toEqual({ state: 'unknown_customer' });
    });

    it('returns the stored details and version of exactly this customer', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await create(a, billingDetails({ company_name: 'Muster Gastro A (erfunden)' }));
      await create(b, onlyCompany('Muster Gastro B (erfunden)'));
      expect(await read(a)).toEqual({
        state: 'saved',
        tenant_id: a,
        version: await versionOf(a),
        details: billingDetails({ company_name: 'Muster Gastro A (erfunden)' }),
      });
      expect(await read(b)).toEqual({
        state: 'saved',
        tenant_id: b,
        version: await versionOf(b),
        details: onlyCompany('Muster Gastro B (erfunden)'),
      });
    });
  });

  describe('creating', () => {
    it('stores the details and names only the filled fields in the audit log', async () => {
      const customer = await newCustomer(migrator);
      const details = {
        ...onlyCompany('Muster Gastro (erfunden)'),
        city: 'Musterstadt (erfunden)',
      };
      const accountId = await create(customer, details);
      expect((await storedBilling(operator, [customer]))[0]).toMatchObject(details);
      expect(await auditOf(accountId)).toEqual([changeLine(customer, ['city', 'company_name'])]);
    });

    it('names all fields when all are filled', async () => {
      const customer = await newCustomer(migrator);
      expect(await auditOf(await create(customer))).toEqual([changeLine(customer, BILLING_FIELDS)]);
    });

    it('leaves the data of another customer alone', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await create(b);
      const before = await storedBilling(operator, [b]);
      const accountId = await create(a);
      expect(await storedBilling(operator, [b])).toEqual(before);
      expect((await auditOf(accountId)).map((line) => line.customer_tenant_id)).toEqual([a]);
    });

    it('refuses an unknown customer and writes nothing', async () => {
      const tenantId = randomUUID();
      const accountId = await newAccount();
      expect(
        await saveBillingDetails({
          accountId,
          tenantId,
          expectedVersion: null,
          details: billingDetails(),
        }),
      ).toEqual({ ok: false, error: 'unknown_customer' });
      expect(await auditOf(accountId)).toEqual([]);
    });

    it('throws for a customer id that is no uuid, before anything is written', async () => {
      const accountId = await newAccount();
      await expect(
        saveBillingDetails({
          accountId,
          tenantId: 'pizzeria-erfunden',
          expectedVersion: null,
          details: billingDetails(),
        }),
      ).rejects.toThrow(expect.objectContaining({ name: expect.stringContaining('ZodError') }));
      expect(await auditOf(accountId)).toEqual([]);
    });
  });

  // Der Weg davor prüft dasselbe Schema; hier geht es um einen Aufrufer, der es ausließe. Die Datenbank allein nähme das
  // unsichtbare Zeichen an, denn ihre Regeln sind weiter als das Schema.
  describe('details the schema refuses', () => {
    const MARK = `Marke-${randomUUID().slice(0, 8)}`;
    it.each<[string, Record<string, unknown>]>([
      ['an invisible format character', { city: `${MARK}\u202eb` }],
      ['a text that is too long', { city: MARK.repeat(20) }],
      ['an empty text', { city: '', street: MARK }],
      ['no company name', { company_name: null, street: MARK }],
      ['an unknown field', { iban: MARK }],
      ['a missing field', { city: undefined, street: MARK }],
    ])('are refused before anything is written: %s', async (_label, change) => {
      const fresh = await newCustomer(migrator);
      const existing = await newCustomer(migrator);
      await create(existing);
      const before = await storedBilling(operator, [fresh, existing]);
      for (const [tenantId, expectedVersion] of [
        [fresh, null],
        [existing, await versionOf(existing)],
      ] as const) {
        const accountId = await newAccount();
        const input = {
          accountId,
          tenantId,
          expectedVersion,
          details: { ...billingDetails(), ...change },
        };
        // Cast begründet: Der Fall umgeht den Typ absichtlich, die Laufzeitprüfung der Funktion ist der Prüfling.
        const error: unknown = await saveBillingDetails(
          input as unknown as Parameters<typeof saveBillingDetails>[0],
        ).then(
          () => undefined,
          (failure: unknown) => failure,
        );
        expect(error).toMatchObject({ name: expect.stringContaining('ZodError') });
        expect(String(error)).not.toContain(MARK);
        expect(await auditOf(accountId)).toEqual([]);
      }
      expect(await storedBilling(operator, [fresh, existing])).toEqual(before);
    });
  });

  describe('changing', () => {
    // Jedes Feld einzeln: Ein in der Änderung vergessenes fiele sonst nicht auf, weil die übrigen weiter stimmen.
    const CHANGED: CompleteBillingDetails = {
      company_name: 'Neue Muster Gastro (erfunden)',
      street: 'Neuer Weg 2',
      postal_code: '00001',
      city: 'Neustadt (erfunden)',
      country: 'AT',
      tax_number: '11/111/11111',
      vat_id: 'ATU00000000',
      contact_name: 'Max Beispiel (erfunden)',
      contact_email: 'neu@example.invalid',
      contact_phone: '+49 30 23125 002',
    };
    it.each(BILLING_FIELDS)('stores a new %s and names only this field', async (field) => {
      const customer = await newCustomer(migrator);
      await create(customer);
      const accountId = await newAccount();
      const details = { ...billingDetails(), [field]: CHANGED[field] };
      expect(details).not.toEqual(billingDetails());
      const result = await saveBillingDetails({
        accountId,
        tenantId: customer,
        expectedVersion: await versionOf(customer),
        details,
      });
      expect(result.ok).toBe(true);
      expect((await storedBilling(operator, [customer]))[0]).toMatchObject(details);
      expect(await auditOf(accountId)).toEqual([changeLine(customer, [field])]);
    });

    it('raises the version, keeps the creation time and names exactly the changed fields', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      const [before] = await storedBilling(operator, [customer]);
      const accountId = await newAccount();
      // Ein Feld anders, eines geleert: Auch das Leeren ist eine Änderung.
      const details = billingDetails({ street: 'Neuer Weg 2', contact_phone: null });
      const result = await saveBillingDetails({
        accountId,
        tenantId: customer,
        expectedVersion: before?.version ?? null,
        details,
      });
      const [after] = await storedBilling(operator, [customer]);
      expect(result).toEqual({ ok: true, version: after?.version });
      expect(after?.version).toBeGreaterThan(before?.version ?? NaN);
      expect(after).toMatchObject({ ...details, created_at: before?.created_at });
      expect(await auditOf(accountId)).toEqual([changeLine(customer, ['contact_phone', 'street'])]);
    });

    it('leaves the data of another customer alone, also with the same version', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await create(a);
      await create(b);
      const before = await storedBilling(operator, [b]);
      expect(await versionOf(a)).toBe(before[0]?.version);
      const accountId = await newAccount();
      const result = await saveBillingDetails({
        accountId,
        tenantId: a,
        expectedVersion: await versionOf(a),
        details: billingDetails({ city: 'Neustadt (erfunden)' }),
      });
      expect(result.ok).toBe(true);
      expect(await storedBilling(operator, [b])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([changeLine(a, ['city'])]);
    });

    it('writes neither row nor audit line when nothing differs', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      const before = await storedBilling(operator, [customer]);
      const accountId = await newAccount();
      const version = await versionOf(customer);
      expect(
        await saveBillingDetails({
          accountId,
          tenantId: customer,
          expectedVersion: version,
          details: billingDetails(),
        }),
      ).toEqual({ ok: true, version });
      expect(await storedBilling(operator, [customer])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([]);
    });
  });

  describe('a version that does not match', () => {
    async function expectConflict(
      tenantId: string,
      expectedVersion: number | null,
      details: CompleteBillingDetails,
    ): Promise<void> {
      const before = await storedBilling(operator, [tenantId]);
      const accountId = await newAccount();
      expect(await saveBillingDetails({ accountId, tenantId, expectedVersion, details })).toEqual({
        ok: false,
        error: 'conflict',
      });
      expect(await storedBilling(operator, [tenantId])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([]);
    }

    it('is a conflict when someone changed the data in between', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      const loaded = await versionOf(customer);
      const accountId = await newAccount();
      await saveBillingDetails({
        accountId,
        tenantId: customer,
        expectedVersion: loaded,
        details: billingDetails({ city: 'Neustadt (erfunden)' }),
      });
      expect(await versionOf(customer)).not.toBe(loaded);
      await expectConflict(customer, loaded, billingDetails({ city: 'Altstadt (erfunden)' }));
    });

    it('is a conflict when the data exists but the first creation is expected', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      await expectConflict(customer, null, billingDetails({ city: 'Neustadt (erfunden)' }));
    });

    // Der Stand entscheidet vor dem Vergleich der Inhalte.
    it('is a conflict even when the content is the same', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      await expectConflict(customer, null, billingDetails());
      await expectConflict(customer, (await versionOf(customer)) + 1, billingDetails());
    });

    it('is a conflict when a version is expected but nothing is stored', async () => {
      await expectConflict(await newCustomer(migrator), 1, billingDetails());
    });
  });

  describe('two saves at the same time', () => {
    it('create one row and one audit line, the other is a conflict', async () => {
      const customer = await newCustomer(migrator);
      const first = await newAccount();
      const second = await newAccount();
      const save = (accountId: string, company: string) =>
        saveBillingDetails({
          accountId,
          tenantId: customer,
          expectedVersion: null,
          details: onlyCompany(company),
        });
      const results = await Promise.all([
        save(first, 'Muster Gastro Eins (erfunden)'),
        save(second, 'Muster Gastro Zwei (erfunden)'),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: 'conflict' }]);
      expect(await storedBilling(operator, [customer])).toHaveLength(1);
      expect([...(await auditOf(first)), ...(await auditOf(second))]).toHaveLength(1);
    });

    // Der unglücklichste Ablauf, erzwungen: Das zweite Anlegen sieht noch keine Zeile und wartet am Primärschlüssel.
    it('answer a creation that waited for another one with a conflict, not with an error', async () => {
      const customer = await newCustomer(migrator);
      const accountId = await newAccount();
      const pid = await operator.query<{ pid: number }>('select pg_backend_pid() as pid');
      await operator.query('begin');
      let saving: ReturnType<typeof saveBillingDetails> | undefined;
      try {
        await operator.query(`select set_config('app.operator_customer_id', $1, true)`, [customer]);
        await insertBilling(operator, customer, onlyCompany('Muster Gastro Zuerst (erfunden)'));
        saving = saveBillingDetails({
          accountId,
          tenantId: customer,
          expectedVersion: null,
          details: onlyCompany('Muster Gastro Danach (erfunden)'),
        });
        // Scheitert das Warten unten, darf dieses Versprechen nicht unbehandelt bleiben.
        saving.catch(() => undefined);
        await untilBlockedBy(migrator, pid.rows[0]?.pid ?? 0);
        await operator.query('commit');
      } catch (error) {
        await operator.query('rollback').catch(() => undefined);
        throw error;
      }
      expect(await saving).toEqual({ ok: false, error: 'conflict' });
      expect((await storedBilling(operator, [customer])).map((row) => row.company_name)).toEqual([
        'Muster Gastro Zuerst (erfunden)',
      ]);
      expect(await auditOf(accountId)).toEqual([]);
    });

    it('from the same version change once, the other is a conflict', async () => {
      const customer = await newCustomer(migrator);
      await create(customer);
      const expectedVersion = await versionOf(customer);
      const first = await newAccount();
      const second = await newAccount();
      const save = (accountId: string, city: string) =>
        saveBillingDetails({
          accountId,
          tenantId: customer,
          expectedVersion,
          details: billingDetails({ city }),
        });
      const results = await Promise.all([
        save(first, 'Nordstadt (erfunden)'),
        save(second, 'Suedstadt (erfunden)'),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: 'conflict' }]);
      expect([...(await auditOf(first)), ...(await auditOf(second))]).toHaveLength(1);
    });
  });

  // Beides oder keines. Der Fehler entsteht in der Datenbank: eine Regel, die es nur für diesen Test gibt.
  describe('one transaction for data and audit line', () => {
    const PROBE_RULE = 'billing_details_probe_ck';

    afterEach(async () => {
      await migrator.query(
        `alter table if exists operator_billing_details drop constraint if exists ${PROBE_RULE}`,
      );
      await migrator.query(
        `alter table operator_audit_log drop constraint if exists ${PROBE_RULE}`,
      );
    });

    async function failingSave(tenantId: string, expectedVersion: number | null) {
      const accountId = await newAccount();
      const failure: unknown = await saveBillingDetails({
        accountId,
        tenantId,
        expectedVersion,
        details: billingDetails({ city: 'Neustadt (erfunden)' }),
      }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(pgError(failure)).toEqual({ code: '23514', constraint: PROBE_RULE });
      return accountId;
    }

    it('stores no change when the audit line cannot be written', async () => {
      const fresh = await newCustomer(migrator);
      const existing = await newCustomer(migrator);
      await create(existing);
      const before = await storedBilling(operator, [fresh, existing]);
      await migrator.query(
        `alter table operator_audit_log add constraint ${PROBE_RULE}
           check (action <> 'operator.billing_details_changed') not valid`,
      );
      await failingSave(fresh, null);
      await failingSave(existing, await versionOf(existing));
      expect(await storedBilling(operator, [fresh, existing])).toEqual(before);
    });

    it('writes no audit line when the change cannot be stored', async () => {
      const customer = await newCustomer(migrator);
      await migrator.query(
        `alter table operator_billing_details add constraint ${PROBE_RULE} check (false) not valid`,
      );
      const accountId = await failingSave(customer, null);
      expect(await auditOf(accountId)).toEqual([]);
      expect(await storedBilling(operator, [customer])).toEqual([]);
    });
  });

  it('never stores a value in the audit log', async () => {
    const marker = `Marke-${randomUUID().slice(0, 8)}`;
    const customer = await newCustomer(migrator);
    const accountId = await create(customer, onlyCompany(`${marker} (erfunden)`));
    const lines = await withOperator((tx) =>
      tx.execute<{ line: string }>(
        sql`select to_jsonb(l)::text as line from operator_audit_log l where account_id = ${accountId}`,
      ),
    );
    expect(lines.rows).toHaveLength(1);
    expect(lines.rows[0]?.line).not.toContain(marker);
  });
});
