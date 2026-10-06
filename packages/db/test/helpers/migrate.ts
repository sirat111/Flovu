import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';

// Wendet die SQL-Migrationen als Eigentuemer-Rolle (`fluvo_migrator`) an — der Schritt, den
// `global-setup.db.ts` vor dem db-Projekt faehrt (AP-017, Bauschritt B5). In Phase 2 gibt es noch
// keinen `migrations`-Ordner: dann wird **nichts** angewendet und die Tabellen fehlen bewusst —
// so sind die DB-Tests aus dem richtigen Grund rot (relation does not exist), nicht wegen Setup.
// Ab Phase 3 (Migration 0000) legt derselbe Schritt die Tabellen samt RLS/Policies/Grants an.

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

export async function applyMigrations(client: Client): Promise<void> {
  let files: readonly string[];
  try {
    const entries = await readdir(MIGRATIONS_DIR);
    files = entries.filter((f) => f.endsWith('.sql')).sort();
  } catch (error) {
    // Noch kein migrations-Ordner (Phase 2) → nichts anzuwenden.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  for (const file of files) {
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    // Eine Migration ist eine Datei mit RLS/Policies/Grants von Hand (Bauschritt B2); als ganze
    // Anweisung ausfuehren.
    await client.query(sql);
  }
}
