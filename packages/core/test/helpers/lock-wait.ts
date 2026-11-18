import type { DbClient } from '@fluvo/db/testing';

// Wartet, bis die Verbindung `pid` an einer Sperre haengt (`pg_locks`), ohne feste Wartezeit: Es wird in jeder Runde
// der Ereignisschleife nachgesehen. Die Grenze ist eine Zeit, keine Rundenzahl — auf einer langsamen Maschine laufen
// weniger Runden —, und sie liegt unter der Test-Frist (20 s), damit der Fehler sagt, worauf gewartet wurde.
export const LOCK_WAIT_LIMIT_MS = 10_000;

export async function untilWaitingOnLock(
  observer: DbClient,
  pid: number,
  what: string,
  limitMs = LOCK_WAIT_LIMIT_MS,
): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    const res = await observer.query<{ n: string }>(
      `select count(*)::text as n from pg_locks where not granted and pid = $1`,
      [pid],
    );
    if (Number(res.rows[0]?.n ?? '0') > 0) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(
    `Testaufbau: ${what} (Verbindung ${pid}) wartet nach ${limitMs} ms noch nicht an einer Sperre.`,
  );
}
