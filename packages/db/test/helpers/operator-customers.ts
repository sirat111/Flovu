import { randomUUID } from 'node:crypto';
import { createTenant } from '@fluvo/db/maintenance';
import type { Client } from 'pg';

// Gemeinsame Stützen der Tests zu Tabellen mit Kunden-Kennung, in die `fluvo_operator` selbst schreibt (ADR 0069,
// Nachträge 2026-12-16 und 2026-12-22): ein bekannter Kunde, eine Transaktion für genau einen Kunden, ein Konto für das
// Protokoll und das Warten auf eine gehaltene Sperre. Alle Angaben sind erfunden. Nicht in `index.ts`: Sie gehören nur
// zu den Tests von packages/db.

const CREATED = new Date('2026-12-01T09:00:00.000Z');

// Ein Restaurant samt seiner Zeile im Verzeichnis, also ein bekannter Kunde.
export async function newCustomer(migrator: Client): Promise<string> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    {
      name: `Test-Pizzeria Kunde ${randomUUID().slice(0, 8)} (erfunden)`,
      timezone: 'Europe/Berlin',
      business_day_cutoff: '05:00',
      transfer_phone: '+49 30 23125 911',
    },
    { now: () => CREATED, newId: () => randomUUID() },
  );
  if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
  return result.tenantId;
}

// Setzt den Kunden nur für diese Transaktion, wie es die Schreibfunktionen tun. Für Tests, die allein die Datenbank
// prüfen; `undefined` lässt ihn ungesetzt.
export async function asCustomer<T>(
  client: Client,
  customerId: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('begin');
  try {
    if (customerId !== undefined) {
      await client.query(`select set_config('app.operator_customer_id', $1, true)`, [customerId]);
    }
    const result = await fn();
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

// Ein Betreiber-Konto, auf das ein Protokolleintrag verweisen kann; angelegt über eine Verbindung als `fluvo_operator`.
export async function newOperatorAccount(operator: Client): Promise<string> {
  const id = randomUUID();
  await operator.query(
    `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
     values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
    [id, `op.${id.slice(0, 8)}`],
  );
  return id;
}

// Wartet, bis eine Verbindung an der von `holder` gehaltenen Sperre hängt; ohne feste Wartezeit.
const LOCK_WAIT_LIMIT_MS = 10_000;
export async function untilBlockedBy(observer: Client, holder: number): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
  while (Date.now() < deadline) {
    const waiting = await observer.query(
      `select 1 from pg_locks l where not l.granted and $1 = any(pg_blocking_pids(l.pid))`,
      [holder],
    );
    if ((waiting.rowCount ?? 0) > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('test setup: the second write never waited for the first');
}
