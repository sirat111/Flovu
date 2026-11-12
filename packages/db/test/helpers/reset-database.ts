import type { Client } from 'pg';
import { z } from 'zod';
import { assertLocalTestDatabase } from './assert-local-db.js';
import { applyMigrations } from './migrate.js';

// Baut die lokale Test-/Demo-DB deterministisch neu auf: alle fluvo-Tabellen im Schema `public`
// verwerfen, das Migrations-Ledger `drizzle` verwerfen, dann alle Migrationen frisch anwenden
// Genutzt von `global-setup.db.ts` und der Vorführung `pnpm demo`.
//
// Verworfen werden nur Tabellen. Legt eine Migration einmal eigene Typen, Funktionen, Sequenzen
// oder Views an, muss sie hier ergänzt werden — sonst scheitert der Neuaufbau an „already exists".
//
// Die Tabellen kommen aus dem Katalog statt aus einer eingefrorenen Liste — eine neue Migration
// braucht hier keinen Nachtrag. Verworfen wird nur, was der aufrufenden Rolle (`fluvo_migrator`)
// gehört und zu keiner Extension gehört: `spatial_ref_sys` von PostGIS bleibt unberührt.
// `drop ... cascade` löst die Fremdschlüssel auf, die Reihenfolge ist egal. Die Namen werden in
// der DB per `format('%I')` gequotet — kein im Client zusammengesetzter SQL-String.
//
// Aufrufer prüfen vorher mit `assertLocalTestDatabase`, dass nur eine lokale DB betroffen ist;
// `resetDatabase` prüft vor dem ersten drop zusätzlich selbst die verbundene DB (siehe unten).
const DROP_OWNED_PUBLIC_TABLES = `
do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and pg_get_userbyid(c.relowner) = current_user
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
      )
  loop
    execute format('drop table if exists public.%I cascade', t.relname);
  end loop;
end
$$`;

const ConnectedDatabase = z.object({ database: z.string() });

// Zweiter Boden unabhängig vom Aufrufer: geprüft wird die DB, mit der die Verbindung wirklich besteht
// (Server-Antwort), und der Host, mit dem der Client verbunden ist — nicht, was in der Umgebung steht.
async function assertConnectedToLocalTestDatabase(migrator: Client): Promise<void> {
  const result = await migrator.query('select current_database() as database');
  const { database } = ConnectedDatabase.parse(result.rows[0]);
  assertLocalTestDatabase({ PGHOST: migrator.host, PGDATABASE: database });
}

export async function resetDatabase(migrator: Client): Promise<void> {
  await assertConnectedToLocalTestDatabase(migrator);
  await migrator.query(DROP_OWNED_PUBLIC_TABLES);
  await migrator.query('drop schema if exists drizzle cascade');
  await applyMigrations(migrator);
}
