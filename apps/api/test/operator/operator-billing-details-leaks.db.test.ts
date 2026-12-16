import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  billingAudit,
  body,
  type Details,
  type Harness,
  newCustomer,
  put,
  send,
  signedInHarness,
  storedRow,
} from './billing-details-support.js';

// Rechnungsdaten verlassen den Server nur in der Antwort auf das Lesen (ADR 0069 und 0071, Nachträge 2026-12-16): nicht
// in Logzeilen, nicht in anderen Antworten, nicht im Protokoll und nicht in einer Meldung an den Meldepunkt. Jedes Feld
// trägt eine eigene Suchmarke. Der gefährlichste Fall ist ein Fehler der Datenbank: PostgreSQL nennt darin die ganze
// Zeile und der Treiber alle Parameter. Alle Angaben sind erfunden.

const RUN = randomUUID().slice(0, 8);
const marker = (field: string): string => `Marke-${RUN}-${field}`;
// Das Land fasst nur zwei Zeichen; gesucht wird es deshalb als ganzes Wort.
const COUNTRY = 'QX';

const MARKED: Details = {
  company_name: `${marker('company')} (erfunden)`,
  street: marker('street'),
  postal_code: `Z-${RUN}`,
  city: marker('city'),
  country: COUNTRY,
  tax_number: marker('tax'),
  vat_id: `V-${RUN}`,
  contact_name: marker('person'),
  contact_email: `m-${RUN}@example.invalid`,
  contact_phone: `+49 30 23125 ${RUN}`,
};

const PROBE_RULE = 'billing_details_leak_probe_ck';

describe('contents of billing details', () => {
  let migrator: DbClient;
  let h: Harness;

  beforeAll(async () => {
    migrator = await connectMigrator();
    h = await signedInHarness(true);
  });

  afterEach(async () => {
    await migrator.query(
      `alter table if exists operator_billing_details drop constraint if exists ${PROBE_RULE}`,
    );
  });

  afterAll(async () => {
    await h?.app.close();
    await closeQuietly(migrator);
  });

  // Jede Marke enthält die Kennung des Laufs; nur das Land wird einzeln gesucht.
  function expectClean(text: string): void {
    expect(text).not.toContain(RUN);
    expect(text).not.toMatch(new RegExp(`\\b${COUNTRY}\\b`));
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
    expectClean((await billingAudit(h.accountId)).map((line) => line.whole_line).join('\n'));
    return res;
  }

  async function versionOf(tenantId: string): Promise<number> {
    const version = (await storedRow(tenantId))?.['version'];
    if (typeof version !== 'number') throw new Error('test setup: no billing details stored');
    return version;
  }

  it('do not leave the server when they are created, changed, read or cleared', async () => {
    const customer = await newCustomer(migrator);
    const audited = (await billingAudit(h.accountId)).length;
    const created = await expectNoLeak(() => put(h, customer, null, MARKED));
    expect(created.statusCode).toBe(200);
    expect(await storedRow(customer)).toMatchObject(MARKED);

    const before = h.logLines.length;
    const read = await send(h, customer);
    // Gegenprobe: Hier stehen die Marken, sie sind also auffindbar.
    expect(read.json()).toMatchObject({ details: MARKED });
    expect(h.logLines.length).toBeGreaterThan(before);
    expectClean(h.logLines.slice(before).join('\n'));

    const loaded = await versionOf(customer);
    const changed = await expectNoLeak(() =>
      put(h, customer, loaded, { ...MARKED, city: marker('city-two') }),
    );
    expect(changed.statusCode).toBe(200);
    // Auch der alte Wert eines geleerten Feldes.
    const reloaded = await versionOf(customer);
    const cleared = await expectNoLeak(() =>
      put(h, customer, reloaded, { ...MARKED, city: null, contact_name: null }),
    );
    expect(cleared.statusCode).toBe(200);
    expect(await billingAudit(h.accountId)).toHaveLength(audited + 3);
  });

  it.each<[string, (valid: string) => string]>([
    [
      'a field that is too long',
      (valid) => valid.replace(marker('street'), marker('street').repeat(200)),
    ],
    ['a control character', (valid) => valid.replace(marker('city'), `${marker('city')}\\u0001`)],
    ['a marked field name', (valid) => valid.replace('"city"', `"${marker('key')}"`)],
    [
      'a marked customer id',
      (valid) => valid.replace(/"tenant_id":"[^"]+"/, `"tenant_id":"${marker('id')}"`),
    ],
    ['broken JSON', (valid) => valid.slice(0, -1)],
    [
      'broken JSON in the middle of a value',
      (valid) => valid.replace(`"${marker('street')}"`, marker('street')),
    ],
  ])('do not leave the server after %s', async (_label, spoil) => {
    const customer = await newCustomer(migrator);
    const valid = JSON.stringify(body(customer, null, MARKED));
    const payload = spoil(valid);
    expect(payload).not.toBe(valid);
    const res = await expectNoLeak(() => put(h, customer, null, MARKED, { payload }));
    expect(res.statusCode).toBe(400);
    expect(await storedRow(customer)).toBeUndefined();
  });

  it('do not leave the server when the request is larger than all fields together', async () => {
    const customer = await newCustomer(migrator);
    const details = { ...MARKED, street: marker('street').repeat(1000) };
    const res = await expectNoLeak(() => put(h, customer, null, details));
    expect(res.statusCode).toBe(413);
    expect(await storedRow(customer)).toBeUndefined();
  });

  it('do not leave the server after a conflict, a mix-up or an unknown customer', async () => {
    const customer = await newCustomer(migrator);
    const other = await newCustomer(migrator);
    expect((await put(h, customer, null, MARKED)).statusCode).toBe(200);
    const conflict = await expectNoLeak(() => put(h, customer, null, MARKED));
    expect(conflict.statusCode).toBe(409);
    const mixUp = await expectNoLeak(() =>
      put(h, customer, null, MARKED, { payload: JSON.stringify(body(other, null, MARKED)) }),
    );
    expect(mixUp.statusCode).toBe(409);
    const unknown = await expectNoLeak(() => put(h, randomUUID(), null, MARKED));
    expect(unknown.statusCode).toBe(404);
  });

  // Eine Regel, die jede neue Zeile ablehnt: Der Fehler nennt die ganze Zeile. Er muss bis zum Meldepunkt kommen, sonst
  // prüfte der Test keinen Fehler.
  it('do not leave the server when the database refuses them', async () => {
    const customer = await newCustomer(migrator);
    const existing = await newCustomer(migrator);
    expect((await put(h, existing, null, MARKED)).statusCode).toBe(200);
    const version = await versionOf(existing);
    await migrator.query(
      `alter table operator_billing_details add constraint ${PROBE_RULE} check (false) not valid`,
    );
    for (const request of [
      () => put(h, customer, null, MARKED),
      () => put(h, existing, version, { ...MARKED, city: marker('city-three') }),
    ]) {
      const reports = h.reports.length;
      const res = await expectNoLeak(request);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
      expect(h.reports.length).toBe(reports + 1);
    }
    expect(await storedRow(customer)).toBeUndefined();
  });

  // Eine Zeile, die das Schema ablehnt, entsteht nur an der Speicherfunktion vorbei: Die Regeln der Datenbank lassen das
  // unsichtbare Zeichen durch. Das Lesen scheitert dann beim Prüfen, und der Fehler trüge sonst den Wert.
  it('do not leave the server when a stored row fails the check on reading', async () => {
    const customer = await newCustomer(migrator);
    const company = `${marker('company')}\u202e`;
    await withOperator(async (tx) => {
      await tx.execute(sql`select set_config('app.operator_customer_id', ${customer}, true)`);
      await tx.execute(
        sql`insert into operator_billing_details (tenant_id, company_name, country) values (${customer}, ${company}, ${COUNTRY})`,
      );
    });
    expect(await storedRow(customer)).toMatchObject({ company_name: company });
    const reports = h.reports.length;
    const res = await expectNoLeak(() => send(h, customer));
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'internal_error' });
    expect(h.reports.length).toBe(reports + 1);
  });
});
