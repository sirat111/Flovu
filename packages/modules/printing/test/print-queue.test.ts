import type { Tx } from '@fluvo/db';
import { databaseQueryError } from '@fluvo/db/testing';
import { describe, expect, it } from 'vitest';
import { fetchNextPrintJob, starCloudPrnt } from '../src/index.js';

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
});
