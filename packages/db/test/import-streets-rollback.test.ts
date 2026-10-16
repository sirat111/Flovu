import { describe, expect, it } from 'vitest';
// Nachbesserung S1 (AP-034, Pruefrunde 1): Scheitert nach einem Einfuege-Fehler auch das Rollback
// (z. B. Verbindung weg), darf der Rollback-Fehler den eigentlichen Fehler nicht ueberdecken — sonst
// sucht man im Betrieb an der falschen Stelle. Ohne DB: die Verbindung wird am Rand ersetzt.
import { importStreets } from '../src/maintenance/import-streets.js';

const CSV = ['street,city,district,postal_code', 'Hauptstraße,Testort (erfunden),,10115'].join(
  '\n',
);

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
});
