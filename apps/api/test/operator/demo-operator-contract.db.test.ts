import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { DemoUi } from '../../demo/demo-fixtures.js';
import { demoOperatorContract } from '../../demo/demo-operator-contract.js';

// Die Vorführung des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22) prüft jeden Schritt selbst; hier läuft sie gegen
// die Test-Datenbank und muss ohne fehlgeschlagene Prüfung durchlaufen.
describe('demo of the contract', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('runs every step with the expected outcome', async () => {
    const failed: string[] = [];
    const output: string[] = [];
    const ui: DemoUi = {
      print: (text) => void output.push(text),
      heading: (step, title) => void output.push(`${step}) ${title}`),
      check: (ok, label) => {
        output.push(label);
        if (!ok) failed.push(label);
      },
      expectStatus: async (label, expected, request) => {
        const res = await request();
        if (res.statusCode !== expected) failed.push(label);
        return res;
      },
    };

    await demoOperatorContract(migrator, ui);

    expect(failed).toEqual([]);
    // Anlegen, zweite Fassung, Ändern und Löschen abgewiesen, Protokoll, Schalter: mehrere Schritte, jeder geprüft.
    expect(output.filter((line) => /^\d+\) /.test(line)).length).toBeGreaterThanOrEqual(4);
    expect(output.length).toBeGreaterThan(output.filter((line) => /^\d+\) /.test(line)).length);
    // Kennungen nur gekürzt.
    expect(output.join('\n')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
