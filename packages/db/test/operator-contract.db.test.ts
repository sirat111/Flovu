import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import { clearTenantDirectoryName } from '@fluvo/db/maintenance';
import * as operatorEntry from '@fluvo/db/operator';
import { appendContractVersion, readContractVersions, withOperator } from '@fluvo/db/operator';
import type { ContractTerms } from '@fluvo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTRACT_TABLE,
  contractTerms,
  insertContractRow,
  storedContractRows,
} from './helpers/contract.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { newCustomer, newOperatorAccount, untilBlockedBy } from './helpers/operator-customers.js';

// Lesen und Anfügen der Vertrags-Fassungen über `@fluvo/db/operator` (ADR 0069, Nachtrag 2026-12-22). Angefügt wird nur
// auf der zuletzt gesehenen Nummer; jede Fassung schreibt in derselben Transaktion genau einen Protokolleintrag mit
// Konto und Kunde, nie mit Beträgen. Die Funktion nimmt den Kunden einmal entgegen. Alle Beträge sind erfunden.

// Siebenstellige Beträge als Suchmarken, die in keiner anderen Spalte des Protokolls stehen können.
const MARKED: ContractTerms = contractTerms({
  setup_fee_cents: 9_876_543,
  minimum_cents: 7_654_329,
  modules: { ...contractTerms().modules, base: { price_cents: 8_765_432 } },
});

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

describe('contract versions through the operator access', () => {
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

  const newAccount = (): Promise<string> => newOperatorAccount(operator);
  const read = (tenantId: string) => withOperator((tx) => readContractVersions(tx, tenantId));

  async function append(
    tenantId: string,
    expectedVersionNo: number | null,
    terms: ContractTerms = contractTerms(),
    accountId?: string,
  ) {
    return appendContractVersion({
      accountId: accountId ?? (await newAccount()),
      tenantId,
      expectedVersionNo,
      terms,
    });
  }

  async function auditOf(accountId: string) {
    const result = await operator.query<{
      action: string;
      via: string;
      customer_tenant_id: string | null;
      changed_fields: string[] | null;
      whole_line: string;
    }>(
      `select action, via, customer_tenant_id, changed_fields, to_jsonb(l)::text as whole_line
         from operator_audit_log l where account_id = $1 order by seq`,
      [accountId],
    );
    return result.rows;
  }

  const versionLine = (tenantId: string) => ({
    action: 'operator.contract_versioned',
    via: 'web',
    customer_tenant_id: tenantId,
    changed_fields: null,
    whole_line: expect.any(String),
  });

  // Die Funktion, die den Kunden setzt, bleibt intern; nach außen gibt es nur benanntes Lesen und Anfügen.
  it('offers only the named read and append functions, not the bound transaction itself', () => {
    const names = Object.keys(operatorEntry);
    expect(names).toEqual(
      expect.arrayContaining(['readContractVersions', 'appendContractVersion']),
    );
    expect(names.filter((name) => name.startsWith('with'))).toEqual(['withOperator']);
  });

  describe('reading', () => {
    it('tells a known customer without a contract from an unknown one', async () => {
      const customer = await newCustomer(migrator);
      expect(await read(customer)).toEqual({ state: 'known', tenant_id: customer, versions: [] });
      expect(await read(randomUUID())).toEqual({ state: 'unknown_customer' });
    });

    // Spätestes „gültig ab“ zuerst, bei gleichem Datum die höchste Nummer: 2 ist rückdatiert, 3 berichtigt 1.
    it('lists the versions latest day first and on the same day highest number first', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null, contractTerms({ valid_from: '2026-12-01' }));
      await append(customer, 1, contractTerms({ valid_from: '2026-11-01', status: 'setup' }));
      await append(customer, 2, contractTerms({ valid_from: '2026-12-01', status: 'paused' }));
      const reading = await read(customer);
      expect(reading).toMatchObject({ state: 'known', tenant_id: customer });
      if (reading.state !== 'known') return;
      expect(reading.versions.map((v) => [v.version_no, v.terms.valid_from])).toEqual([
        [3, '2026-12-01'],
        [1, '2026-12-01'],
        [2, '2026-11-01'],
      ]);
    });

    it('returns exactly the stored terms, not booked apart from booked for free', async () => {
      const customer = await newCustomer(migrator);
      const terms = contractTerms({
        valid_from: '2020-01-01',
        status: 'cancelled',
        minimum_cents: null,
        modules: {
          base: { price_cents: 0 },
          kitchen: { price_cents: 0 },
          kitchen_station: { price_cents: 0, count: 99 },
          driver: null,
          website: { price_cents: 10_000_000 },
          phone_ai: null,
          whatsapp: null,
        },
      });
      await append(customer, null, terms);
      const reading = await read(customer);
      expect(reading).toEqual({
        state: 'known',
        tenant_id: customer,
        versions: [{ version_no: 1, created_at: expect.stringMatching(ISO_UTC), terms }],
      });
    });

    it('still knows a customer whose name was cleared, and appends for it', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      expect(await clearTenantDirectoryName(migrator, customer)).toEqual({ ok: true });
      expect(await append(customer, 1, contractTerms({ status: 'cancelled' }))).toEqual({
        ok: true,
        version_no: 2,
      });
      const reading = await read(customer);
      expect(reading).toMatchObject({ state: 'known', tenant_id: customer });
      if (reading.state === 'known') expect(reading.versions).toHaveLength(2);
    });
  });

  describe('appending', () => {
    it('starts at 1, counts on and stores the time of the database in UTC', async () => {
      const customer = await newCustomer(migrator);
      const before = Date.now();
      expect(await append(customer, null)).toEqual({ ok: true, version_no: 1 });
      expect(await append(customer, 1, contractTerms({ status: 'paused' }))).toEqual({
        ok: true,
        version_no: 2,
      });
      const reading = await read(customer);
      if (reading.state !== 'known') throw new Error('test setup: customer unknown');
      for (const version of reading.versions) {
        expect(version.created_at).toMatch(ISO_UTC);
        // Uhr der Datenbank, nicht des Tests: Eine Minute Abstand genügt gegen jede Verschiebung im Container.
        expect(Date.parse(version.created_at)).toBeGreaterThan(before - 60_000);
      }
    });

    it('writes exactly one audit line naming account and customer, without amounts', async () => {
      const customer = await newCustomer(migrator);
      const accountId = await newAccount();
      expect(await append(customer, null, MARKED, accountId)).toEqual({ ok: true, version_no: 1 });
      expect(await append(customer, 1, MARKED, accountId)).toEqual({ ok: true, version_no: 2 });
      const lines = await auditOf(accountId);
      expect(lines).toEqual([versionLine(customer), versionLine(customer)]);
      for (const amount of [9_876_543, 7_654_329, 8_765_432]) {
        expect(lines.map((line) => line.whole_line).join('\n')).not.toContain(String(amount));
      }
    });

    it('leaves the versions of another customer alone and names only its own', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await append(b, null, contractTerms({ setup_fee_cents: 3434 }));
      const before = await storedContractRows(operator, [b]);
      const accountId = await newAccount();
      // Dieselbe Nummer bei beiden Kunden: Die Nummer allein schützt nicht vor dem falschen Kunden.
      expect(await append(a, null, contractTerms({ setup_fee_cents: 1212 }), accountId)).toEqual({
        ok: true,
        version_no: 1,
      });
      expect(await storedContractRows(operator, [b])).toEqual(before);
      expect((await auditOf(accountId)).map((line) => line.customer_tenant_id)).toEqual([a]);
      const readingA = await read(a);
      if (readingA.state !== 'known') throw new Error('test setup: customer unknown');
      expect(readingA.tenant_id).toBe(a);
      expect(readingA.versions.map((v) => v.terms.setup_fee_cents)).toEqual([1212]);
    });

    it('refuses an unknown customer and writes nothing', async () => {
      const tenantId = randomUUID();
      const accountId = await newAccount();
      expect(await append(tenantId, null, contractTerms(), accountId)).toEqual({
        ok: false,
        error: 'unknown_customer',
      });
      expect(await auditOf(accountId)).toEqual([]);
      expect(await storedContractRows(operator, [tenantId])).toEqual([]);
    });

    it('throws for a customer id that is no uuid, before anything is written', async () => {
      const accountId = await newAccount();
      await expect(append('pizzeria-erfunden', null, contractTerms(), accountId)).rejects.toThrow(
        expect.objectContaining({ name: expect.stringContaining('ZodError') }),
      );
      expect(await auditOf(accountId)).toEqual([]);
    });

    // Der Weg davor prüft dasselbe Schema; hier geht es um einen Aufrufer, der es ausließe.
    it.each<[string, Record<string, unknown>]>([
      ['no base', { modules: { ...contractTerms().modules, base: null } }],
      [
        'stations without the kitchen manager',
        { modules: { ...contractTerms().modules, kitchen: null } },
      ],
      ['a minimum of 0', { minimum_cents: 0 }],
      ['a fraction of a cent', { setup_fee_cents: 77.5 }],
      ['a day after 2099', { valid_from: '2100-01-01' }],
      ['an unknown field', { note: 'erfunden' }],
    ])('refuses terms with %s before anything is written', async (_label, change) => {
      const customer = await newCustomer(migrator);
      const accountId = await newAccount();
      // Cast begründet: Der Fall umgeht den Typ absichtlich, die Laufzeitprüfung der Funktion ist der Prüfling.
      const terms = { ...contractTerms(), ...change } as unknown as ContractTerms;
      await expect(append(customer, null, terms, accountId)).rejects.toThrow(
        expect.objectContaining({ name: expect.stringContaining('ZodError') }),
      );
      expect(await auditOf(accountId)).toEqual([]);
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    });
  });

  describe('a number that does not match', () => {
    async function expectConflict(
      tenantId: string,
      expectedVersionNo: number | null,
      terms: ContractTerms,
    ): Promise<void> {
      const before = await storedContractRows(operator, [tenantId]);
      const accountId = await newAccount();
      expect(await append(tenantId, expectedVersionNo, terms, accountId)).toEqual({
        ok: false,
        error: 'conflict',
      });
      expect(await storedContractRows(operator, [tenantId])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([]);
    }

    it('is a conflict when someone appended in between', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, contractTerms({ status: 'paused' }));
      await expectConflict(customer, 1, contractTerms({ status: 'cancelled' }));
    });

    it('is a conflict when versions exist but the first one is expected', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await expectConflict(customer, null, contractTerms({ status: 'paused' }));
    });

    // Die Nummer entscheidet vor dem Vergleich der Inhalte: Ein Doppelklick schriebe sonst eine Dublette.
    it('is a conflict even when the content is the same', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await expectConflict(customer, null, contractTerms());
    });

    it('is a conflict when a number is expected that is not the latest', async () => {
      const customer = await newCustomer(migrator);
      await expectConflict(customer, 1, contractTerms());
      await append(customer, null);
      await expectConflict(customer, 2, contractTerms());
    });
  });

  // Eine Kündigung soll gelten: Eine Fassung, die später beginnt, machte den Vertrag von selbst wieder lebendig.
  describe('a cancellation before a later version', () => {
    const CANCELLED = contractTerms({ valid_from: '2027-01-01', status: 'cancelled' });
    const PRICE_CHANGE = contractTerms({
      valid_from: '2027-03-01',
      modules: { ...contractTerms().modules, base: { price_cents: 4321 } },
    });

    async function cancel(tenantId: string, expectedVersionNo: number, cancelLater?: true) {
      const accountId = await newAccount();
      const result = await appendContractVersion({
        accountId,
        tenantId,
        expectedVersionNo,
        terms: CANCELLED,
        ...(cancelLater === undefined ? {} : { cancelLater }),
      });
      return { accountId, result };
    }
    const daysOf = async (tenantId: string) =>
      (await storedContractRows(operator, [tenantId])).map((row) => [
        row.version_no,
        row['status'],
      ]);

    it('is refused and writes nothing', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, PRICE_CHANGE);
      const before = await storedContractRows(operator, [customer]);
      const { accountId, result } = await cancel(customer, 2);
      expect(result).toEqual({ ok: false, error: 'later_versions' });
      expect(await storedContractRows(operator, [customer])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([]);
    });

    it('cancels every later version as well when asked to, one audit line each', async () => {
      const other = await newCustomer(migrator);
      await append(other, null, PRICE_CHANGE);
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, PRICE_CHANGE);
      await append(customer, 2, contractTerms({ valid_from: '2027-06-01', status: 'paused' }));
      const before = await storedContractRows(operator, [customer]);
      const otherBefore = await storedContractRows(operator, [other]);

      const { accountId, result } = await cancel(customer, 3, true);

      expect(result).toEqual({ ok: true, version_no: 6 });
      // Nichts überschrieben: Die geplanten Fassungen stehen unverändert da, die neuen gelten an denselben Tagen.
      expect((await storedContractRows(operator, [customer])).slice(0, 3)).toEqual(before);
      const reading = await read(customer);
      if (reading.state !== 'known') throw new Error('customer missing');
      const added = reading.versions.filter((version) => version.version_no > 3);
      expect(added.map(({ version_no, terms }) => [version_no, terms])).toEqual([
        [6, contractTerms({ valid_from: '2027-06-01', status: 'cancelled' })],
        [5, { ...PRICE_CHANGE, status: 'cancelled' }],
        [4, CANCELLED],
      ]);
      expect(await auditOf(accountId)).toEqual([
        versionLine(customer),
        versionLine(customer),
        versionLine(customer),
      ]);
      expect(await storedContractRows(operator, [other])).toEqual(otherBefore);
    });

    it('counts only what applies later: neither a replaced nor an already cancelled version', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, PRICE_CHANGE);
      await append(customer, 2, contractTerms({ valid_from: '2027-03-01', status: 'cancelled' }));
      const { result } = await cancel(customer, 3);
      expect(result).toEqual({ ok: true, version_no: 4 });
    });

    it('replaces a version of the same day without asking', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null, contractTerms({ valid_from: '2027-01-01' }));
      const { result } = await cancel(customer, 1);
      expect(result).toEqual({ ok: true, version_no: 2 });
    });

    it('adds nothing more when asked to cancel later versions and there are none', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      const { result } = await cancel(customer, 1, true);
      expect(result).toEqual({ ok: true, version_no: 2 });
      expect(await daysOf(customer)).toEqual([
        [1, 'active'],
        [2, 'cancelled'],
      ]);
    });

    it('is a conflict first when the number is stale', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, PRICE_CHANGE);
      expect((await cancel(customer, 1, true)).result).toEqual({ ok: false, error: 'conflict' });
      expect(await daysOf(customer)).toHaveLength(2);
    });

    it('throws when anything but a cancellation asks to cancel later versions', async () => {
      const customer = await newCustomer(migrator);
      await expect(
        appendContractVersion({
          accountId: await newAccount(),
          tenantId: customer,
          expectedVersionNo: null,
          terms: contractTerms(),
          cancelLater: true,
        }),
      ).rejects.toThrow();
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    });

    it('leaves a version alone that is planned after the cancellation', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await cancel(customer, 1);
      expect(await append(customer, 2, PRICE_CHANGE)).toEqual({ ok: true, version_no: 3 });
    });
  });

  describe('two appends at the same time', () => {
    it('create one version and one audit line, the other is a conflict', async () => {
      const customer = await newCustomer(migrator);
      const first = await newAccount();
      const second = await newAccount();
      const results = await Promise.all([
        append(customer, null, contractTerms({ status: 'setup' }), first),
        append(customer, null, contractTerms({ status: 'active' }), second),
      ]);
      expect(results.filter((result) => result.ok)).toEqual([{ ok: true, version_no: 1 }]);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: 'conflict' }]);
      expect(await storedContractRows(operator, [customer])).toHaveLength(1);
      expect([...(await auditOf(first)), ...(await auditOf(second))]).toHaveLength(1);
    });

    // Der unglücklichste Ablauf, erzwungen: Das zweite Anfügen sieht die erste Fassung noch nicht und wartet an der
    // Nummer.
    it('answer an append that waited for another one with a conflict, not with an error', async () => {
      const customer = await newCustomer(migrator);
      const accountId = await newAccount();
      const pid = await operator.query<{ pid: number }>('select pg_backend_pid() as pid');
      await operator.query('begin');
      let appending: ReturnType<typeof appendContractVersion> | undefined;
      try {
        await operator.query(`select set_config('app.operator_customer_id', $1, true)`, [customer]);
        await insertContractRow(operator, customer, 1, contractTerms({ status: 'setup' }));
        appending = appendContractVersion({
          accountId,
          tenantId: customer,
          expectedVersionNo: null,
          terms: contractTerms({ status: 'active' }),
        });
        // Scheitert das Warten unten, darf dieses Versprechen nicht unbehandelt bleiben.
        appending.catch(() => undefined);
        await untilBlockedBy(migrator, pid.rows[0]?.pid ?? 0);
        await operator.query('commit');
      } catch (error) {
        await operator.query('rollback').catch(() => undefined);
        throw error;
      }
      expect(await appending).toEqual({ ok: false, error: 'conflict' });
      expect((await storedContractRows(operator, [customer])).map((row) => row['status'])).toEqual([
        'setup',
      ]);
      expect(await auditOf(accountId)).toEqual([]);
    });
  });

  // Beides oder keines. Der Fehler entsteht in der Datenbank: eine Regel, die es nur für diesen Test gibt.
  describe('one transaction for version and audit line', () => {
    const PROBE_RULE = 'contract_versions_probe_ck';

    afterEach(async () => {
      await migrator.query(
        `alter table if exists ${CONTRACT_TABLE} drop constraint if exists ${PROBE_RULE}`,
      );
      await migrator.query(
        `alter table operator_audit_log drop constraint if exists ${PROBE_RULE}`,
      );
    });

    async function failingAppend(tenantId: string, expectedVersionNo: number | null) {
      const accountId = await newAccount();
      const failure: unknown = await append(
        tenantId,
        expectedVersionNo,
        contractTerms(),
        accountId,
      ).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(pgError(failure)).toEqual({ code: '23514', constraint: PROBE_RULE });
      return accountId;
    }

    it('stores no version when the audit line cannot be written', async () => {
      const fresh = await newCustomer(migrator);
      const existing = await newCustomer(migrator);
      await append(existing, null);
      const before = await storedContractRows(operator, [fresh, existing]);
      await migrator.query(
        `alter table operator_audit_log add constraint ${PROBE_RULE}
           check (action <> 'operator.contract_versioned') not valid`,
      );
      await failingAppend(fresh, null);
      await failingAppend(existing, 1);
      expect(await storedContractRows(operator, [fresh, existing])).toEqual(before);
    });

    it('writes no audit line when the version cannot be stored', async () => {
      const customer = await newCustomer(migrator);
      await migrator.query(
        `alter table ${CONTRACT_TABLE} add constraint ${PROBE_RULE} check (false) not valid`,
      );
      const accountId = await failingAppend(customer, null);
      expect(await auditOf(accountId)).toEqual([]);
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    });

    it('stores no cancellation at all when a later version cannot be cancelled with it', async () => {
      const customer = await newCustomer(migrator);
      await append(customer, null);
      await append(customer, 1, contractTerms({ valid_from: '2027-03-01' }));
      const before = await storedContractRows(operator, [customer]);
      await migrator.query(
        `alter table ${CONTRACT_TABLE} add constraint ${PROBE_RULE}
           check (status <> 'cancelled' or valid_from <> '2027-03-01') not valid`,
      );
      const accountId = await newAccount();
      const failure: unknown = await appendContractVersion({
        accountId,
        tenantId: customer,
        expectedVersionNo: 2,
        terms: contractTerms({ valid_from: '2027-01-15', status: 'cancelled' }),
        cancelLater: true,
      }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(pgError(failure)).toEqual({ code: '23514', constraint: PROBE_RULE });
      expect(await storedContractRows(operator, [customer])).toEqual(before);
      expect(await auditOf(accountId)).toEqual([]);
    });
  });
});
