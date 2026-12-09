import { randomUUID } from 'node:crypto';
import { pgError, sql } from '@fluvo/db';
import { withOperator } from '@fluvo/db/operator';
import { describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';

// `withOperator` ist der einzige Weg des Betreiber-Bereichs zur Datenbank (ADR 0069 A): eine Transaktion
// über einen eigenen Pool, angemeldet als `fluvo_operator`. Was er darf, entscheidet die Datenbank —
// hier wird belegt, dass der Weg wirklich diese Rolle benutzt und keinen Restaurant-Kontext trägt.

async function failureCode(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return pgError(error).code;
  }
  throw new Error('expected the query to fail');
}

describe('withOperator', () => {
  it('runs as fluvo_operator, never as the runtime role', async () => {
    const result = await withOperator((tx) => tx.execute(sql`select current_user as role`));
    expect(result.rows).toEqual([{ role: 'fluvo_operator' }]);
  });

  it('carries no restaurant context', async () => {
    const result = await withOperator((tx) =>
      tx.execute(sql`select nullif(current_setting('app.tenant_id', true), '') as tenant`),
    );
    expect(result.rows).toEqual([{ tenant: null }]);
  });

  it('appends to the audit log and reads the entry back', async () => {
    const action = `probe.${randomUUID().replaceAll('-', '')}`;
    await withOperator((tx) =>
      tx.execute(sql`insert into operator_audit_log (action) values (${action})`),
    );
    const result = await withOperator((tx) =>
      tx.execute(sql`select action from operator_audit_log where action = ${action}`),
    );
    expect(result.rows).toEqual([{ action }]);
  });

  // Die Policy von `orders` liest `current_setting('app.tenant_id')` und wird beim Planen ausgewertet, vor der
  // Prüfung des Tabellenrechts. Ohne Kontext scheitert die Abfrage deshalb an der Einstellung (42704 nie
  // gesetzt, 22P02 auf einer Pool-Verbindung leer zurückgeblieben), erst mit Kontext an der Rechteprüfung
  // (42501). Abgelehnt wird in beiden Fällen (ADR 0069 A). Der Fall ohne Kontext belegt deshalb kein fehlendes
  // Recht, nur dass die Abfrage vorher scheitert; der Rechte-Beweis ist der Fall mit gültigem Kontext.
  it('fails to query orders without a restaurant context, before any privilege check (SQLSTATE 42704 or 22P02)', async () => {
    expect(['42704', '22P02']).toContain(
      await failureCode(() => withOperator((tx) => tx.execute(sql`select 1 from orders limit 1`))),
    );
  });

  it('privilege: cannot read orders even with a valid restaurant context (SQLSTATE 42501)', async () => {
    const migrator = await connectMigrator();
    let tenantId: string;
    try {
      tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Betreiber-Probe (erfunden)' }))
        .id;
    } finally {
      await closeQuietly(migrator);
    }
    expect(
      await failureCode(() =>
        withOperator(async (tx) => {
          await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
          return tx.execute(sql`select 1 from orders limit 1`);
        }),
      ),
    ).toBe('42501');
  });

  it('cannot change the audit log (SQLSTATE 42501)', async () => {
    const action = `probe.${randomUUID().replaceAll('-', '')}`;
    await withOperator((tx) =>
      tx.execute(sql`insert into operator_audit_log (action) values (${action})`),
    );
    expect(
      await failureCode(() =>
        withOperator((tx) =>
          tx.execute(sql`delete from operator_audit_log where action = ${action}`),
        ),
      ),
    ).toBe('42501');
  });

  it('rolls back everything when the callback fails', async () => {
    const action = `probe.${randomUUID().replaceAll('-', '')}`;
    await expect(
      withOperator(async (tx) => {
        await tx.execute(sql`insert into operator_audit_log (action) values (${action})`);
        throw new Error('erfundener Abbruch');
      }),
    ).rejects.toThrow('erfundener Abbruch');
    const result = await withOperator((tx) =>
      tx.execute(sql`select action from operator_audit_log where action = ${action}`),
    );
    expect(result.rows).toEqual([]);
  });
});
