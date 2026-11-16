import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { demoErrorReport } from '../demo/demo-error-report.js';
import type { DemoUi } from '../demo/demo-fixtures.js';

// Die Vorführung des Meldewegs (ADR 0060) prüft jeden Schritt selbst; hier läuft sie gegen die Test-Datenbank
// und muss ohne fehlgeschlagene Prüfung durchlaufen.
describe('demo of the error report path', () => {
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
        if (!ok) failed.push(label);
      },
      expectStatus: async (label, expected, request) => {
        const res = await request();
        if (res.statusCode !== expected) failed.push(label);
        return res;
      },
    };

    await demoErrorReport(migrator, ui);

    expect(failed).toEqual([]);
    expect(output.filter((line) => /^\d+\) /.test(line))).toHaveLength(5);
    // Die Ausgabe nennt IDs nur gekürzt und nie den erfundenen Fehlertext.
    expect(output.join('\n')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(output.join('\n')).not.toContain('Erika');
  });
});
