// Großzügige Fristen, bevor das erste `withOperator` den Pool erzeugt: Die Anfragen warten hier an einer gehaltenen
// Tabellensperre, bis der Test sie freigibt, auch auf einer langsamen Maschine.
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '120000';
process.env['FLOVU_STATEMENT_TIMEOUT_MS'] = '120000';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  askAccess,
  auditOf,
  codeOf,
  harness,
  operatorGet,
  seedDirectoryRestaurant,
  signedIn,
  signOut,
  type Restaurant,
} from './customer-access-support.js';

// Die Betreiber-Sitzung endet, während der Code für den Zugriff auf einen Betrieb geprüft wird (ADR 0075 Punkt 2): Das
// Abmelden räumt offene Tickets des Kontos weg, aber das Ticket dieser Anfrage gibt es da noch nicht. Es darf danach
// auch nicht mehr entstehen. Gegen echtes PostgreSQL; die Sperre hält eine eigene Verbindung, ohne feste Wartezeiten.

const WAIT_LIMIT_MS = 10_000;

describe('a sign-out while the code is being checked', () => {
  let blocker: DbClient;
  let observer: DbClient;
  let restaurant: Restaurant;

  beforeAll(async () => {
    blocker = await connectMigrator();
    observer = await connectMigrator();
    restaurant = await seedDirectoryRestaurant(observer, 'Test-Pizzeria Wettlauf (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(blocker);
    await closeQuietly(observer);
  });

  // Wartet, bis so viele Abfragen an der Konten-Tabelle stehen. Antwortet die Anfrage vorher, ist das das Ergebnis.
  async function untilWaiting(
    count: number,
    request: Promise<{ readonly statusCode: number }>,
  ): Promise<string> {
    const answer: string[] = [];
    void request.then(
      (res) => answer.push(`answered ${res.statusCode}`),
      () => answer.push('failed'),
    );
    const deadline = Date.now() + WAIT_LIMIT_MS;
    while (Date.now() < deadline) {
      const res = await observer.query<{ n: string }>(
        `select count(*)::text as n from pg_locks
          where not granted and relation = 'operator_accounts'::regclass`,
      );
      if (Number(res.rows[0]?.n ?? '0') >= count) return 'waiting';
      if (answer[0] !== undefined) return answer[0];
      await new Promise((resolve) => setImmediate(resolve));
    }
    return 'timed out';
  }

  it('leaves no ticket behind and answers 401', async () => {
    const h = harness();
    try {
      const { account, cookie } = await signedIn(h);
      // Lesen geht weiter (die Sitzungsprüfung), jede Zeilensperre auf ein Konto wartet: zuerst die der Code-Prüfung,
      // dann die der Protokollzeile des Abmeldens. Steht auch die an, ist die Sitzung im Speicher schon beendet.
      await blocker.query('begin');
      await blocker.query('lock table operator_accounts in exclusive mode');
      let access: ReturnType<typeof askAccess>;
      let leaving: ReturnType<typeof signOut>;
      try {
        access = askAccess(h, cookie, restaurant.tenantId, codeOf(h, account));
        expect(await untilWaiting(1, access)).toBe('waiting');
        leaving = signOut(h, cookie);
        expect(await untilWaiting(2, leaving)).toBe('waiting');
      } finally {
        await blocker.query('commit');
      }
      const [refused, left] = await Promise.all([access, leaving]);
      expect(left.statusCode).toBe(204);
      expect(refused.statusCode).toBe(401);
      expect(refused.json()).toEqual({ error: 'unauthorized' });
      expect(h.store.storedKeys()).toEqual([]);
      expect((await operatorGet(h, '/session', cookie)).statusCode).toBe(401);
      expect((await auditOf(account.accountId)).join(' ')).not.toContain('customer_access');
    } finally {
      await h.app.close();
    }
  });
});
