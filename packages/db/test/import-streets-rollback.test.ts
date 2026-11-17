import { describe, expect, it } from 'vitest';
// Scheitert nach einem Einfuege-Fehler auch das Rollback
// (z. B. Verbindung weg), darf der Rollback-Fehler den eigentlichen Fehler nicht ueberdecken — sonst
// sucht man im Betrieb an der falschen Stelle. Ohne DB: die Verbindung wird am Rand ersetzt.
import { MissingRowCountError } from '../src/maintenance/errors.js';
import { importStreetRows, importStreets } from '../src/maintenance/import-streets.js';

const CSV = ['street,city,district,postal_code', 'Hauptstraße,Testort (erfunden),,10115'].join(
  '\n',
);

// Zeichnet die gesendeten Befehle auf; die Antwort auf ein INSERT kommt von `insertAnswer`.
function recordingClient(insertAnswer: unknown) {
  const sent: string[] = [];
  const values: unknown[][] = [];
  return {
    sent,
    values,
    query(text: string, params?: unknown[]): Promise<unknown> {
      const command = text.trim().split(/\s+/)[0] ?? '';
      sent.push(command);
      if (command === 'insert') {
        values.push(params ?? []);
        return Promise.resolve(insertAnswer);
      }
      return Promise.resolve({ rowCount: null });
    },
  };
}

describe('importStreets rollback handling', () => {
  it('rethrows the original insert error even when the rollback fails too', async () => {
    const insertError = new Error('insert failed (erfunden)');
    const rollbackError = new Error('rollback failed (erfunden)');
    const fakeClient = {
      query(text: string): Promise<{ rowCount: number | null }> {
        if (text === 'begin') return Promise.resolve({ rowCount: null });
        if (text === 'rollback') return Promise.reject(rollbackError);
        return Promise.reject(insertError);
      },
    };
    await expect(importStreets(fakeClient, CSV)).rejects.toBe(insertError);
  });

  it('an answer without a row count rolls back and says that nothing was written', async () => {
    const client = recordingClient({});
    const failure = importStreets(client, CSV);
    await expect(failure).rejects.toBeInstanceOf(MissingRowCountError);
    expect(client.sent).toEqual(['begin', 'insert', 'rollback']);
  });
});

describe('importStreetRows', () => {
  it('takes rows that were checked already and writes their normal forms', async () => {
    const client = recordingClient({ rowCount: 1 });
    const result = await importStreetRows(client, [
      {
        street: 'Teststr. (erfunden)',
        city: 'Testort (erfunden)',
        district: null,
        postal_code: '10 115',
      },
    ]);
    expect(result).toEqual({ inserted: 1, skipped: 0 });
    expect(client.sent).toEqual(['begin', 'insert', 'commit']);
    expect(client.values[0]).toEqual([
      ['Teststr. (erfunden)'],
      ['Testort (erfunden)'],
      [null],
      ['10 115'],
      ['teststrasse (erfunden)'],
      ['testort (erfunden)'],
      [''],
      ['10115'],
    ]);
  });
});
