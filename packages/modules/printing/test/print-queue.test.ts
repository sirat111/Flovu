import type { Tx } from '@fluvo/db';
import { databaseQueryError } from '@fluvo/db/testing';
import { describe, expect, it } from 'vitest';
import { fetchNextPrintJob, starCloudPrnt, toCp1252 } from '../src/index.js';

// Fehlerwege des Abholens ohne Datenbank (ADR 0056 Punkt 6): Ein Fehler der Datenbank beim Lesen laeuft durch, und
// der Auftrag wird NICHT als fehlgeschlagen markiert — er bleibt offen und kommt beim naechsten Abholen wieder. Ein
// fehlendes Restaurant-Profil ist ein Fehler des ganzen Restaurants, nicht dieses Auftrags. Nur eine verletzte
// Invariante beim Lesen der Bestellung macht den Auftrag `failed`.
//
// Der Ersatz fuer `tx` beantwortet die Abfragen in ihrer Reihenfolge: Auftrag sperren, Profil lesen, Bestellung lesen,
// Zustand setzen. IDs erfunden.

const PRINTER = {
  tenant_id: '0a11ce00-0000-4000-8000-0000000000a1',
  device_id: '0a11ce00-0000-4000-8000-0000000000b2',
};
const NOW = new Date('2026-10-06T10:00:00.000Z');
const JOB = {
  id: '0a11ce00-0000-4000-8000-0000000000c3',
  order_id: '0a11ce00-0000-4000-8000-0000000000d4',
  copy_label: 'single',
  bon_type: 'initial',
  status: 'queued',
};
const PROFILE = {
  name: 'Test-Pizzeria (erfunden)',
  timezone: 'Europe/Berlin',
  street_line: null,
  postal_code: null,
  city: null,
  phone: null,
};

type Answer = readonly Record<string, unknown>[] | Error;

function scriptedTx(answers: readonly Answer[]): { readonly tx: Tx; calls(): number } {
  let calls = 0;
  const fake = {
    execute(): Promise<{ rows: readonly Record<string, unknown>[] }> {
      const answer = answers[calls];
      calls += 1;
      if (answer === undefined) return Promise.reject(new Error('unexpected query'));
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve({ rows: answer });
    },
  };
  return {
    // Die Funktionen nutzen von der Transaktion nur `execute`; ein vollstaendiger Ersatz brauchte eine Datenbank.
    tx: fake as unknown as Tx,
    calls: () => calls,
  };
}

describe('fetchNextPrintJob error paths', () => {
  it('lets a database error while reading the order through and changes no job', async () => {
    const error = databaseQueryError();
    const { tx, calls } = scriptedTx([[JOB], [PROFILE], error]);

    await expect(fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW)).rejects.toBe(error);
    // Kein viertes `execute`: kein `update` auf den Auftrag.
    expect(calls()).toBe(3);
  });

  it('lets a missing restaurant profile through and changes no job', async () => {
    const { tx, calls } = scriptedTx([[JOB], []]);

    await expect(fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW)).rejects.toThrow();
    expect(calls()).toBe(2);
  });

  it('lets a database error while reading the profile through and changes no job', async () => {
    const error = databaseQueryError();
    const { tx, calls } = scriptedTx([[JOB], error]);

    await expect(fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW)).rejects.toBe(error);
    expect(calls()).toBe(2);
  });

  it('marks the job failed when reading the order breaks an invariant (control)', async () => {
    const { tx, calls } = scriptedTx([
      [JOB],
      [PROFILE],
      new Error('readOrderDetail: Invariante verletzt'),
      [],
    ]);

    const result = await fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW);

    expect(result).toMatchObject({
      kind: 'unprintable',
      jobId: JOB.id,
      reason: 'order_unreadable',
    });
    expect(calls()).toBe(4);
  });

  it.each([
    ['an unknown bon type', { ...JOB, bon_type: 'unbekannt' }],
    ['an unknown copy', { ...JOB, copy_label: 'unbekannt' }],
  ])('marks the job failed instead of failing every fetch for %s', async (_label, job) => {
    const { tx, calls } = scriptedTx([[job], [PROFILE], []]);

    const result = await fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW);

    expect(result).toMatchObject({ kind: 'unprintable', jobId: JOB.id, reason: 'job_unreadable' });
    expect(calls()).toBe(3);
  });

  it('names the order of a job that cannot be printed, so the failure can be reported with it', async () => {
    const { tx } = scriptedTx([[{ ...JOB, bon_type: 'changed' }], [PROFILE], []]);

    const result = await fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW);

    expect(result).toMatchObject({ kind: 'unprintable', jobId: JOB.id, orderId: JOB.order_id });
  });
});

// Bon-Arten beim Abholen (FA-06 4d): Ein Nachdruck entsteht wie der Erstdruck aus dem heutigen Stand der Bestellung
// und traegt „NACHDRUCK“; der geaenderte Bon hat noch kein Layout und bleibt nicht druckbar. Das Lesen der Bestellung
// beantwortet der Ersatz mit Kopf, Positionen und Kombi-Gruppen einer erfundenen Mitnahme-Bestellung.
describe('fetchNextPrintJob by bon type', () => {
  const ORDER_HEAD = {
    id: JOB.order_id,
    order_number: '27',
    order_type: 'takeaway',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    current_revision: 1,
    business_date: '2026-10-06',
    created_at: '2026-10-06T09:55:00.000Z',
    confirmed_minutes: null,
    requested_time: null,
    subtotal_cents: 450,
    total_cents: 450,
    manual_total_cents: null,
    delivery_fee_cents: null,
    details_order_id: null,
    contact_name: null,
    contact_phone: null,
    note: null,
    delivery_street: null,
    delivery_house_number: null,
    delivery_postal_code: null,
    delivery_city_district: null,
    delivery_floor: null,
    zone_name: null,
    ended_at: null,
    reason_code: null,
    customer_data_erased: false,
  };
  const ORDER_ITEM = {
    position_no: 1,
    quantity: 1,
    item_number_snapshot: null,
    item_name_snapshot: 'Tiramisu',
    variant_name_snapshot: null,
    unit_price_cents: 450,
    line_total_cents: 450,
    choices_snapshot: [],
    options_snapshot: [],
    removals_snapshot: [],
    credit_cents: 0,
    note: null,
    offer_id: null,
    offer_name_snapshot: null,
    list_price_cents: null,
    combo_group_no: null,
  };
  const REPRINT_MARK = toCp1252('NACHDRUCK');

  function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
    for (let start = 0; start + needle.length <= haystack.length; start += 1) {
      if (needle.every((byte, offset) => haystack[start + offset] === byte)) return true;
    }
    return false;
  }

  // Zeiten so, wie die Datenbank sie als JSON-Text liefert; in Berlin 11:58 und 11:56.
  const REPRINT_CREATED_AT = '2026-10-06T09:58:00+00:00';
  const FIRST_PRINTED_AT = '2026-10-06T09:56:30.5+00:00';

  function fetchWithOrder(bonType: string) {
    const scripted = scriptedTx([
      [{ ...JOB, bon_type: bonType, created_at: REPRINT_CREATED_AT }],
      [PROFILE],
      [ORDER_HEAD],
      [ORDER_ITEM],
      [],
      [],
    ]);
    return { ...scripted, result: fetchNextPrintJob(scripted.tx, PRINTER, starCloudPrnt, NOW) };
  }

  // Nach dem Lesen der Bestellung fragt ein Nachdruck nach dem ersten bestaetigten Druck seines Exemplars.
  function fetchReprint(firstPrintedAt: string | null) {
    const scripted = scriptedTx([
      [{ ...JOB, bon_type: 'reprint', created_at: REPRINT_CREATED_AT }],
      [PROFILE],
      [ORDER_HEAD],
      [ORDER_ITEM],
      [],
      [{ first_printed_at: firstPrintedAt }],
      [],
    ]);
    return { ...scripted, result: fetchNextPrintJob(scripted.tx, PRINTER, starCloudPrnt, NOW) };
  }

  it('renders a reprint job with "NACHDRUCK" and marks it fetched', async () => {
    const { result, calls } = fetchReprint(FIRST_PRINTED_AT);

    const fetched = await result;

    expect(fetched).toMatchObject({ kind: 'job', jobId: JOB.id, refetched: false });
    if (fetched.kind !== 'job') throw new Error('expected a job');
    expect(containsBytes(fetched.bytes, REPRINT_MARK)).toBe(true);
    // Das siebte `execute` setzt den Auftrag auf `fetched`.
    expect(calls()).toBe(7);
  });

  it('prints the time of the reprint job and of the first print in the time zone of the restaurant', async () => {
    const fetched = await fetchReprint(FIRST_PRINTED_AT).result;

    if (fetched.kind !== 'job') throw new Error('expected a job');
    expect(containsBytes(fetched.bytes, toCp1252('Nachdruck 11:58 · Erstdruck 11:56'))).toBe(true);
  });

  it('prints only the time of the reprint job when no first print was confirmed', async () => {
    const fetched = await fetchReprint(null).result;

    if (fetched.kind !== 'job') throw new Error('expected a job');
    expect(containsBytes(fetched.bytes, toCp1252('Nachdruck 11:58'))).toBe(true);
    expect(containsBytes(fetched.bytes, toCp1252('Erstdruck'))).toBe(false);
  });

  it('renders the initial job of the same order without "NACHDRUCK" (control)', async () => {
    const { result } = fetchWithOrder('initial');

    const fetched = await result;

    if (fetched.kind !== 'job') throw new Error('expected a job');
    expect(containsBytes(fetched.bytes, REPRINT_MARK)).toBe(false);
  });

  it('still marks a changed job unprintable, without reading the order', async () => {
    const { tx, calls } = scriptedTx([[{ ...JOB, bon_type: 'changed' }], [PROFILE], []]);

    const result = await fetchNextPrintJob(tx, PRINTER, starCloudPrnt, NOW);

    expect(result).toMatchObject({
      kind: 'unprintable',
      jobId: JOB.id,
      reason: 'bon_type_not_supported',
    });
    expect(calls()).toBe(3);
  });
});
