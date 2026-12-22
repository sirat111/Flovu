import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { DemoUi } from '../../demo/demo-fixtures.js';
import { demoOperatorAccess } from '../../demo/demo-operator-access.js';

// Die Vorführung des Betreiber-Zugriffs auf den Betrieb eines Restaurants (ADR 0075) prüft jeden Schritt selbst; hier
// läuft sie gegen die Test-Datenbank und muss ohne fehlgeschlagene Prüfung durchlaufen.
describe('demo of the operator access to a restaurant', () => {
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

    await demoOperatorAccess(migrator, ui);

    expect(failed).toEqual([]);
    expect(output.filter((line) => /^\d+\) /.test(line))).toHaveLength(7);
    // Kennungen nur gekürzt, keine Meldung der Datenbank.
    const text = output.join('\n');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/permission denied|violates|SQLSTATE/i);
  });
});
