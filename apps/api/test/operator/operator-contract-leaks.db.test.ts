import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { type Harness, newCustomer, signedInHarness } from './billing-details-support.js';
import {
  appendBody,
  appendContract,
  contractAudit,
  MODULES,
  readContract,
  storedVersions,
  type Terms,
} from './contract-support.js';

// Beträge, Satz und Status eines Vertrags verlassen den Server nur in der Antwort auf das Lesen (ADR 0069, Nachtrag
// 2026-12-22): nicht in Logzeilen, nicht in Fehlerantworten, nicht in der Antwort auf das Anfügen, nicht im Protokoll
// und nicht in einer Meldung an den Meldepunkt. Die Beträge sind siebenstellige Suchmarken, die sonst nirgends stehen;
// den Satz verraten die Feldnamen, den Status sein Wort. Der gefährlichste Fall ist ein Fehler der Datenbank:
// PostgreSQL nennt darin die ganze Zeile und der Treiber alle Parameter. Alle Werte sind erfunden.

const MARKED_AMOUNTS = [9_876_543, 8_765_432, 7_654_329, 6_543_217, 5_432_176];
const MARKED: Terms = {
  valid_from: '2026-12-01',
  status: 'paused',
  commission_rate_bp: 4321,
  setup_fee_cents: 9_876_543,
  minimum_cents: 7_654_329,
  modules: {
    ...MODULES,
    base: { price_cents: 8_765_432 },
    kitchen_station: { price_cents: 6_543_217, count: 2 },
    phone_ai: { price_cents: 5_432_176 },
  },
};
const FIELD_NAMES = ['commission_rate_bp', 'setup_fee_cents', 'minimum_cents', 'price_cents'];

const PROBE_RULE = 'contract_leak_probe_ck';
const STATUS_RULE = 'operator_contract_versions_status_ck';

describe('contents of a contract', () => {
  let migrator: DbClient;
  let h: Harness;

  beforeAll(async () => {
    migrator = await connectMigrator();
    h = await signedInHarness(undefined, { contract: true });
  });

  afterEach(async () => {
    await migrator.query(
      `alter table if exists operator_contract_versions drop constraint if exists ${PROBE_RULE}`,
    );
  });

  afterAll(async () => {
    await h?.app.close();
    await closeQuietly(migrator);
  });

  function expectClean(text: string): void {
    for (const amount of MARKED_AMOUNTS) expect(text).not.toContain(String(amount));
    for (const name of FIELD_NAMES) expect(text).not.toContain(name);
    expect(text).not.toMatch(/\bpaused\b/);
  }

  // Führt die Anfrage aus und prüft alles, was dabei nach außen ging. Die Logzeilen müssen da sein, sonst bewiese die
  // Suche nichts.
  async function expectNoLeak(
    request: () => Promise<LightMyRequestResponse>,
  ): Promise<LightMyRequestResponse> {
    const lines = h.logLines.length;
    const reports = h.reports.length;
    const res = await request();
    expectClean(res.body);
    expectClean(JSON.stringify(res.headers));
    expect(h.logLines.length).toBeGreaterThan(lines);
    expectClean(h.logLines.slice(lines).join('\n'));
    expectClean(JSON.stringify(h.reports.slice(reports)));
    expectClean((await contractAudit(h.accountId)).map((line) => line.whole_line).join('\n'));
    return res;
  }

  it('do not leave the server when versions are appended and read', async () => {
    const customer = await newCustomer(migrator);
    const audited = (await contractAudit(h.accountId)).length;
    const first = await expectNoLeak(() => appendContract(h, customer, null, MARKED));
    expect(first.statusCode).toBe(201);

    const before = h.logLines.length;
    const read = await readContract(h, customer);
    // Gegenprobe: Hier stehen die Marken, sie sind also auffindbar.
    expect(read.json()).toMatchObject({ versions: [{ terms: MARKED }] });
    expect(read.body).toContain(String(MARKED_AMOUNTS[0]));
    expect(h.logLines.length).toBeGreaterThan(before);
    expectClean(h.logLines.slice(before).join('\n'));

    const second = await expectNoLeak(() =>
      appendContract(h, customer, 1, { ...MARKED, valid_from: '2027-01-01' }),
    );
    expect(second.statusCode).toBe(201);
    expect(await contractAudit(h.accountId)).toHaveLength(audited + 2);
  });

  const valid = (customer: string): string => JSON.stringify(appendBody(customer, null, MARKED));
  it.each<[string, (text: string) => string]>([
    ['a fraction in a marked amount', (text) => text.replace('9876543', '9876543.5')],
    ['a marked amount above the limit', (text) => text.replace('8765432', '98765432')],
    ['an unknown status', (text) => text.replace('"paused"', '"paused-erfunden"')],
    ['a marked module name', (text) => text.replace('"website"', '"price_cents_9876543"')],
    ['broken JSON', (text) => text.slice(0, -1)],
    ['broken JSON in the middle of a value', (text) => text.replace('"paused"', 'paused')],
  ])('do not leave the server after %s', async (_label, spoil) => {
    const customer = await newCustomer(migrator);
    const payload = spoil(valid(customer));
    expect(payload).not.toBe(valid(customer));
    const res = await expectNoLeak(() => appendContract(h, customer, null, MARKED, { payload }));
    expect(res.statusCode).toBe(400);
    expect(await storedVersions(customer)).toEqual([]);
  });

  it('do not leave the server when the request is too large', async () => {
    const customer = await newCustomer(migrator);
    const payload = JSON.stringify({
      ...appendBody(customer, null, MARKED),
      padding: String(MARKED_AMOUNTS[0]).repeat(10_000),
    });
    const res = await expectNoLeak(() => appendContract(h, customer, null, MARKED, { payload }));
    expect(res.statusCode).toBe(413);
    expect(await storedVersions(customer)).toEqual([]);
  });

  it('do not leave the server after a conflict, a mix-up or an unknown customer', async () => {
    const customer = await newCustomer(migrator);
    const other = await newCustomer(migrator);
    expect((await appendContract(h, customer, null, MARKED)).statusCode).toBe(201);
    const conflict = await expectNoLeak(() => appendContract(h, customer, null, MARKED));
    expect(conflict.statusCode).toBe(409);
    const mixUp = await expectNoLeak(() =>
      appendContract(h, customer, 1, MARKED, {
        payload: JSON.stringify(appendBody(other, 1, MARKED)),
      }),
    );
    expect(mixUp.statusCode).toBe(409);
    const unknown = await expectNoLeak(() => appendContract(h, randomUUID(), null, MARKED));
    expect(unknown.statusCode).toBe(404);
  });

  // Eine Regel, die jede neue Zeile ablehnt: Der Fehler nennt die ganze Zeile. Er muss bis zum Meldepunkt kommen, sonst
  // prüfte der Test keinen Fehler.
  it('do not leave the server when the database refuses them', async () => {
    const customer = await newCustomer(migrator);
    const existing = await newCustomer(migrator);
    expect((await appendContract(h, existing, null, MARKED)).statusCode).toBe(201);
    await migrator.query(
      `alter table operator_contract_versions add constraint ${PROBE_RULE} check (false) not valid`,
    );
    for (const request of [
      () => appendContract(h, customer, null, MARKED),
      () => appendContract(h, existing, 1, { ...MARKED, valid_from: '2027-01-01' }),
    ]) {
      const reports = h.reports.length;
      const res = await expectNoLeak(request);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
      expect(h.reports.length).toBe(reports + 1);
    }
    expect(await storedVersions(customer)).toEqual([]);
    expect(await storedVersions(existing)).toHaveLength(1);
  });

  // Eine gespeicherte Zeile, die das Schema nicht trägt: Das Lesen scheitert an der Prüfung, und deren Meldung nennt den
  // abgelehnten Wert samt erlaubter Werte. Die Datenbank ließe die Zeile nie zu; der Test löst dafür kurz die Regel des
  // Status und die erzwungene Zeilen-Sicherheit und baut beides samt Zeile danach wieder genau so zurück.
  it('do not leave the server when a stored version cannot be read', async () => {
    const customer = await newCustomer(migrator);
    expect((await appendContract(h, customer, null, MARKED)).statusCode).toBe(201);
    try {
      await migrator.query('begin');
      await migrator.query(`alter table operator_contract_versions drop constraint ${STATUS_RULE}`);
      await migrator.query('alter table operator_contract_versions no force row level security');
      await migrator.query(
        `insert into operator_contract_versions
           (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, minimum_cents,
            base_price_cents, kitchen_price_cents, kitchen_station_price_cents, kitchen_station_count,
            phone_ai_price_cents)
         values ($1, 2, '2026-12-10', 'paused-erfunden', 4321, 9876543, 7654329, 8765432, 0, 6543217, 2, 5432176)`,
        [customer],
      );
      await migrator.query('alter table operator_contract_versions force row level security');
      await migrator.query('commit');

      const reports = h.reports.length;
      const res = await expectNoLeak(() => readContract(h, customer));
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
      expect(h.reports.length).toBe(reports + 1);
    } finally {
      await migrator.query('rollback').catch(() => undefined);
      await migrator.query('begin');
      await migrator.query('alter table operator_contract_versions no force row level security');
      await migrator.query('grant delete on operator_contract_versions to current_user');
      await migrator.query(
        `delete from operator_contract_versions where tenant_id = $1 and version_no = 2`,
        [customer],
      );
      await migrator.query('revoke delete on operator_contract_versions from current_user');
      await migrator.query('alter table operator_contract_versions force row level security');
      await migrator.query(
        `alter table operator_contract_versions drop constraint if exists ${STATUS_RULE}`,
      );
      await migrator.query(
        `alter table operator_contract_versions add constraint ${STATUS_RULE}
           check (status in ('setup', 'active', 'paused', 'cancelled'))`,
      );
      await migrator.query('commit');
    }
    expect(await storedVersions(customer)).toHaveLength(1);
    expect((await readContract(h, customer)).statusCode).toBe(200);
  });
});
