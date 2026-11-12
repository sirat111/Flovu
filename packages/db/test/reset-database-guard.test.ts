import type { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { resetDatabase } from './helpers/reset-database.js';

// resetDatabase prüft selbst, welche Datenbank tatsächlich verbunden ist, bevor es etwas verwirft —
// unabhängig davon, ob der Aufrufer vorher `assertLocalTestDatabase` gerufen hat. Geprüft wird nur die
// Reihenfolge: deshalb ein aufzeichnender Platzhalter statt einer echten Verbindung.

const STOP = 'stopped before migrations';

function recordingClient(host: string, database: string): { client: Client; statements: string[] } {
  const statements: string[] = [];
  const fake = {
    host,
    query: (text: string): Promise<{ rows: unknown[] }> => {
      statements.push(text);
      // Erlaubte DB: beim ersten drop anhalten — die Migrationen braucht dieser Test nicht.
      if (/\bdrop\b/i.test(text)) return Promise.reject(new Error(STOP));
      return Promise.resolve({ rows: [{ database }] });
    },
  };
  // `as unknown as Client`: resetDatabase nutzt vor dem ersten drop nur `host` und `query`; ein
  // vollständiger pg-Client wäre hier eine echte Verbindung, die der Reihenfolge-Test nicht braucht.
  return { client: fake as unknown as Client, statements };
}

const isDrop = (text: string): boolean => /\bdrop\b/i.test(text);

describe('resetDatabase guards the connected database itself', () => {
  it('refuses a connected pilot database without issuing any drop', async () => {
    const { client, statements } = recordingClient('127.0.0.1', 'fluvo_pilot');
    await expect(resetDatabase(client)).rejects.toThrow(/Abbruch/);
    expect(statements.some(isDrop)).toBe(false);
  });

  it('refuses a non-local connection without issuing any drop', async () => {
    const { client, statements } = recordingClient('db.example.com', 'fluvo_test');
    await expect(resetDatabase(client)).rejects.toThrow(/Abbruch/);
    expect(statements.some(isDrop)).toBe(false);
  });

  it('asks the server for the connected database before the first drop', async () => {
    const { client, statements } = recordingClient('127.0.0.1', 'fluvo_test');
    await expect(resetDatabase(client)).rejects.toThrow(STOP);
    const firstDrop = statements.findIndex(isDrop);
    const askedDatabase = statements.findIndex((s) => /current_database\(\)/i.test(s));
    expect(askedDatabase).toBeGreaterThanOrEqual(0);
    expect(askedDatabase).toBeLessThan(firstDrop);
  });
});
