import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  sqlTemplatesOf,
  tenantBindingOf,
  tenantTableNames,
} from '@fluvo/db/testing';

// Regel 6: Jede Abfrage des Kerns bindet jede gelesene Tenant-Tabelle im Text selbst an den Tenant der Sitzung, nicht
// nur ueber RLS. Die Tests der Lesewege pruefen die tatsaechlich gesendeten Abfragen; dieser Test liest jede
// SQL-Vorlage in `packages/core/src`, auch die der Befehle, die kein Formtest ausfuehrt, und jeden Baustein fuer sich:
// Auch ein Baustein bindet seine Tabellen selbst an den Tenant der Sitzung, statt an einen Alias der Abfrage, in die er
// eingesetzt wird. Die Tenant-Tabellen kommen aus dem Katalog.

const SOURCE_DIR = new URL('../src/', import.meta.url);

describe('every query in packages/core binds the tenant tables it reads, not only through RLS', () => {
  let migrator: DbClient;
  let tenantTables: ReadonlySet<string>;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('finds no read of a tenant table that is not bound to the tenant of the session', () => {
    const unbound: string[] = [];
    let reads = 0;
    const files = readdirSync(SOURCE_DIR).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.d.ts'),
    );
    for (const file of files) {
      const source = readFileSync(new URL(file, SOURCE_DIR), 'utf8');
      for (const template of sqlTemplatesOf(source)) {
        const binding = tenantBindingOf(template.text, tenantTables);
        reads += binding.reads.length;
        for (const read of binding.unbound) {
          unbound.push(`${file}:${String(template.line)} ${read.table} ${read.alias}`);
        }
      }
    }
    // Sonst liefe die Pruefung ins Leere (Verzeichnis oder Tabellen falsch gelesen).
    expect(reads).toBeGreaterThan(200);
    expect(unbound).toEqual([]);
  });
});
