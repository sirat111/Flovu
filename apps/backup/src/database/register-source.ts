// Lesen des Löschregisters für den Schieber (ADR 0066 Abschnitt 7) mit der nur lesenden Sicherungsrolle: Sie liest
// `deletion_log` über alle Restaurants (pg_read_all_data, BYPASSRLS) und darf nichts schreiben. Eine eigene Verbindung
// je Lauf, getrennt von der Sicherung und ihrer Sperre. Jede Zeile wird geprüft; eine, die nicht passt, lässt den Lauf
// scheitern, statt still übergangen zu werden.
import pg from 'pg';
import { z } from 'zod';
import type { BackupConfig } from '../config.ts';
import { RegisterEntrySchema, type RegisterEntry } from '../register/entry.ts';
import type { RegisterSnapshot, RegisterSource } from '../register/push.ts';
import { sourceClientConfig } from './source.ts';
import { REGISTER_AFTER_SQL, REGISTER_ENTRY_AT_SQL, REGISTER_SNAPSHOT_SQL } from './sql-files.ts';

const SnapshotSchema = z.object({
  xmin: z.string().regex(/^\d+$/),
  xmax: z.string().regex(/^\d+$/),
});

function entries(rows: readonly unknown[]): RegisterEntry[] {
  return rows.map((row) => {
    const parsed = RegisterEntrySchema.safeParse(row);
    // Die Meldung von Zod kann Werte wiederholen; der Name genügt.
    if (!parsed.success) throw new Error('deletion_log row does not match the register entry form');
    return parsed.data;
  });
}

export async function connectRegisterSource(cfg: BackupConfig['source']): Promise<RegisterSource> {
  const client = new pg.Client({
    ...sourceClientConfig(cfg),
    application_name: 'fluvo-backup-register',
  });
  // Ohne Zuhörer beendet ein Verbindungsfehler im Leerlauf den Prozess; der nächste Aufruf scheitert dann ohnehin.
  client.on('error', () => {});
  await client.connect();
  return {
    async after(seq, limit) {
      return entries((await client.query(REGISTER_AFTER_SQL, [seq, limit])).rows);
    },
    async entryAt(seq) {
      return entries((await client.query(REGISTER_ENTRY_AT_SQL, [seq])).rows)[0];
    },
    async snapshot(): Promise<RegisterSnapshot> {
      const row = SnapshotSchema.parse((await client.query(REGISTER_SNAPSHOT_SQL)).rows[0]);
      return { xmin: BigInt(row.xmin), xmax: BigInt(row.xmax) };
    },
    async close() {
      await client.end();
    },
  };
}
