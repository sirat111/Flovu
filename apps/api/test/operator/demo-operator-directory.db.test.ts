import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { DemoUi } from '../../demo/demo-fixtures.js';
import { demoOperatorDirectory } from '../../demo/demo-operator-directory.js';

// Die Vorführung des Verzeichnisses der Restaurants (ADR 0069) prüft jeden Schritt selbst; hier läuft sie gegen die
// Test-Datenbank und muss ohne fehlgeschlagene Prüfung durchlaufen.
describe('demo of the tenant directory', () => {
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

    await demoOperatorDirectory(migrator, ui);

    expect(failed).toEqual([]);
    expect(output.filter((line) => /^\d+\) /.test(line))).toHaveLength(6);
    const text = output.join('\n');
    expect(text.match(/→ abgewiesen/g)).toHaveLength(6);
    // Kennungen nur gekürzt, keine Meldung der Datenbank.
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/permission denied|violates|SQLSTATE/i);
  });
});
