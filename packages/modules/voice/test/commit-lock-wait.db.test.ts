import { sql, withTenant } from '@fluvo/db';
import { tenantCheckPort } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Bestellung und Rueckruf-Zettel vom Telefon: Das Festschreiben ist die letzte Wartestelle und bekommt, was von der Frist
// des Aufrufs uebrig ist, mindestens die Frist der uebrigen Stellen. Danach steht genau eine Bestellung bzw. ein Zettel;
// reicht die Zeit nicht, steht nichts, und die Wiederholung legt an. Ein Ausloeser, der erst beim Festschreiben
// laeuft und nur fuer das Test-Restaurant gilt, verlangt eine Sperre, die eine zweite Sitzung haelt. Echte Datenbank,
// Laufzeitrolle, erfundene Daten.

// Zwei Verbindungen im Pool: Zwei Versuche laufen wirklich nebeneinander, und zwei gleichzeitige Zugriffe sehen beide.
process.env['FLOVU_PG_POOL_MAX'] = '2';

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 778';
// Die Sperrfristen der uebrigen Wartestellen (`check-port.ts`), ausdruecklich benannt: Laenger haelt die zweite Sitzung.
const ORDER_LOCK_MS = 650;
const TICKET_LOCK_MS = 350;
const HOLD_LIMIT_MS = 10_000;
// Was der Aufrufer als Restzeit nennt; das Festschreiben laesst davon 100 ms fuer die Antwort frei.
const REMAINING_MS = 8_000;
const COMMIT_LIMIT_MS = 7_900;

describe('waiting for a lock while committing', () => {
  let migrator: DbClient;
  let holder: DbClient;
  let tenantId: string;
  let item: OrderableItem;
  let guard: { readonly name: string; readonly lockClass: number; readonly limitClass: number };

  beforeAll(async () => {
    migrator = await connectMigrator();
    holder = await connectMigrator();
    tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Festschreiben (erfunden)' })).id;
    await seedAlwaysOpen(migrator, tenantId);
    await seedIntakeTablet(migrator, tenantId);
    const { categoryId } = await seedMenuTree(migrator, tenantId);
    item = await seedOrderableItem(migrator, tenantId, categoryId, {
      name: 'Pizza Festschreiben (erfunden)',
      priceCents: 990,
    });
  });

  afterAll(async () => {
    await closeQuietly(holder);
    await closeQuietly(migrator);
  });

  // Umbauten an der gemeinsamen Tabelle warten nur kurz und versuchen es dann erneut: Hinter einem wartenden Umbau
  // stuenden sonst die Zettel der gleichzeitig laufenden Testdateien an. Ohne eigene Frist: Die Zeitgrenze des Tests
  // beendet ihn, danach schliesst `afterAll` die Verbindung und damit die Schleife.
  async function alter(statement: string): Promise<void> {
    for (;;) {
      try {
        await migrator.query(`begin; set local lock_timeout = '100ms'; ${statement}; commit`);
        return;
      } catch (error: unknown) {
        await migrator.query('rollback');
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        if (code !== '55P03') throw error;
      }
    }
  }

  // Der Ausloeser haelt zuerst seine eigene Sperrfrist fest (als Nummer einer geteilten Sperre, in `pg_locks` lesbar) und
  // verlangt dann die Sperre der zweiten Sitzung.
  beforeEach(async () => {
    guard = {
      name: `test_commit_wait_${randomUUID().replaceAll('-', '')}`,
      lockClass: randomInt(1, 2 ** 30),
      limitClass: randomInt(2 ** 30, 2 ** 31 - 1),
    };
    await migrator.query(`
      create function ${guard.name}() returns trigger language plpgsql as $$
      begin
        perform pg_advisory_xact_lock_shared(
          ${guard.limitClass}, (select setting::int from pg_settings where name = 'lock_timeout'));
        perform pg_advisory_xact_lock_shared(${guard.lockClass}, 1);
        return null;
      end $$`);
  });

  afterEach(async () => {
    await holder.query('rollback');
    await alter(`drop trigger if exists ${guard.name} on callback_tickets`);
    await migrator.query(`drop function if exists ${guard.name}()`);
  });

  const guardTickets = () =>
    alter(`create constraint trigger ${guard.name} after insert or update on callback_tickets
             deferrable initially deferred for each row
             when (new.tenant_id = '${tenantId}'::uuid) execute function ${guard.name}()`);

  // Haelt die Sperre, bis jemand laenger als `waitedMs` auf sie gewartet hat, gibt sie dann frei und nennt die
  // Sperrfrist, die beim Festschreiben galt. Warten, messen und freigeben laufen in der Datenbank, nach ihrer Uhr: Ein
  // langsamer Testprozess verlaengert das Halten nicht.
  async function hold(): Promise<{ releaseAfter: (waitedMs: number) => Promise<number> }> {
    await holder.query('begin');
    await holder.query('select pg_advisory_xact_lock($1, 1)', [guard.lockClass]);
    return {
      releaseAfter: async (waitedMs) => {
        await holder.query(`
          do $$
          declare
            waiting integer;
            give_up timestamptz := clock_timestamp() + interval '${HOLD_LIMIT_MS} ms';
          begin
            loop
              select w.pid into waiting from pg_locks w
               where w.locktype = 'advisory' and w.classid = ${guard.lockClass} and not w.granted
                 and clock_timestamp() - w.waitstart > interval '${waitedMs} ms';
              exit when waiting is not null or clock_timestamp() > give_up;
              perform pg_sleep(0.01);
            end loop;
            perform set_config('flovu_test.commit_limit', coalesce((
              select max(l.objid::bigint)::text from pg_locks l
               where l.locktype = 'advisory' and l.classid = ${guard.limitClass} and l.pid = waiting), ''), false);
          end $$;
          commit`);
        const res = await holder.query<{ limit: string }>(
          `select current_setting('flovu_test.commit_limit') as limit`,
        );
        return Number(res.rows[0]?.limit || Number.NaN);
      },
    };
  }

  const ctxOf = (callId: string) => ({ callId, now: NOW, callerPhone: PHONE });

  async function quoteOf(callId: string): Promise<string> {
    const saved = await tenantCheckPort(tenantId).saveQuote(
      {
        order_type: 'pickup',
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        contact_name: 'Testkund',
      },
      ctxOf(callId),
      () => true,
      undefined,
    );
    if (!('outcome' in saved) || saved.outcome !== 'ok') throw new Error('kein Angebot');
    return saved.quote_id;
  }

  const portWithTimeLeft = (remainingMs = REMAINING_MS) =>
    tenantCheckPort(tenantId, { remainingMs: () => remainingMs });
  const openTicket = (callId: string, remainingMs?: number) =>
    portWithTimeLeft(remainingMs).openCallbackTicket({ reason: 'other' }, ctxOf(callId));
  const createOrder = (quoteId: string, callId: string, remainingMs?: number) =>
    portWithTimeLeft(remainingMs).createOrder(quoteId, ctxOf(callId), () => true, undefined);

  // Ein Angebot an einem Anruf mit Zettel: Der Zettel bekommt die Bestellung nachgetragen, so greift der Ausloeser auch
  // beim Anlegen.
  async function quoteWithTicket(callId: string): Promise<string> {
    const quoteId = await quoteOf(callId);
    await openTicket(callId);
    return quoteId;
  }

  async function rowsOf(callId: string): Promise<{ orders: number; tickets: number }> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ orders: number; tickets: number }>(
        `select (select count(*)::int from orders o
                  where o.idempotency_key in (
                    select 'quote:' || q.id from order_quotes q where q.conversation_ref = c.id)) as orders,
                (select count(*)::int from callback_tickets t where t.conversation_ref = c.id) as tickets
           from voice_calls c where c.provider_call_id = $1`,
        [callId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('kein Anruf');
      return row;
    });
  }

  it('an order gets through once and the repeat finds the same one', async () => {
    const callId = fakeProviderId('call_commit_order');
    const quoteId = await quoteWithTicket(callId);
    await guardTickets();
    const lock = await hold();

    const [created, limit] = await Promise.all([
      createOrder(quoteId, callId),
      lock.releaseAfter(ORDER_LOCK_MS + 100),
    ]);

    expect(created).toMatchObject({ outcome: 'ordered', order_type: 'pickup' });
    expect(limit).toBe(COMMIT_LIMIT_MS);
    expect(await rowsOf(callId)).toEqual({ orders: 1, tickets: 1 });
    expect(await createOrder(quoteId, callId)).toEqual(created);
    expect(await rowsOf(callId)).toEqual({ orders: 1, tickets: 1 });
  });

  it('an order whose time is up still waits as long as for any other lock', async () => {
    const callId = fakeProviderId('call_commit_late');
    const quoteId = await quoteWithTicket(callId);
    await guardTickets();
    const lock = await hold();

    const [created, limit] = await Promise.all([
      createOrder(quoteId, callId, 0),
      lock.releaseAfter(0),
    ]);

    expect(created).toMatchObject({ outcome: 'ordered' });
    expect(limit).toBe(ORDER_LOCK_MS);
    expect(await rowsOf(callId)).toEqual({ orders: 1, tickets: 1 });
  });

  it('an order that waits too long leaves nothing behind, and the repeat creates it once', async () => {
    const callId = fakeProviderId('call_commit_busy');
    const quoteId = await quoteWithTicket(callId);
    await guardTickets();
    await hold();

    expect(await createOrder(quoteId, callId, 0)).toEqual({ unavailable: 'conversation_busy' });
    expect(await rowsOf(callId)).toEqual({ orders: 0, tickets: 1 });

    await holder.query('rollback');
    expect(await createOrder(quoteId, callId)).toMatchObject({ outcome: 'ordered' });
    expect(await rowsOf(callId)).toEqual({ orders: 1, tickets: 1 });
  });

  it('the longer wait ends with the transaction, the next restaurant gets the usual limit', async () => {
    const other = await seedTenant(migrator, { name: 'Test-Pizzeria Nebenan (erfunden)' });
    // Beide Verbindungen des Pools: Jede Transaktion bleibt offen, bis auch die andere gelesen hat.
    const poolLimits = async (): Promise<ReadonlyMap<number, string>> => {
      const limits = new Map<number, string>();
      let bothRead: () => void = () => undefined;
      const read = new Promise<void>((resolve) => (bothRead = resolve));
      const look = () =>
        withTenant(other.id, async (tx) => {
          const res = await tx.execute<{ pid: number; limit: string }>(
            sql`select pg_backend_pid() as pid, current_setting('lock_timeout') as limit`,
          );
          for (const row of res.rows) limits.set(row.pid, row.limit);
          if (limits.size === 2) bothRead();
          await read;
        });
      await Promise.all([look(), look()]);
      return limits;
    };
    const callId = fakeProviderId('call_commit_pool');
    const quoteId = await quoteOf(callId);
    const before = await poolLimits();

    expect(await createOrder(quoteId, callId)).toMatchObject({ outcome: 'ordered' });

    expect(await poolLimits()).toEqual(before);
  });

  it('a repeat during the wait does not create a second order', async () => {
    const callId = fakeProviderId('call_commit_repeat');
    const quoteId = await quoteWithTicket(callId);
    await guardTickets();
    const lock = await hold();

    const [first, second] = await Promise.all([
      createOrder(quoteId, callId),
      createOrder(quoteId, callId),
      lock.releaseAfter(100),
    ]);

    const settled = await createOrder(quoteId, callId);
    expect(settled).toMatchObject({ outcome: 'ordered' });
    expect([first, second]).toContainEqual(settled);
    // Wer hinter dem anderen wartete, bekam dieselbe Bestellung oder „belegt", je nachdem, wie lange es dauerte.
    for (const answer of [first, second]) {
      expect([settled, { unavailable: 'conversation_busy' }]).toContainEqual(answer);
    }
    expect(await rowsOf(callId)).toEqual({ orders: 1, tickets: 1 });
  });

  it('a callback ticket gets through once', async () => {
    const callId = fakeProviderId('call_commit_ticket');
    await quoteOf(callId);
    await guardTickets();
    const lock = await hold();

    const [opened, limit] = await Promise.all([
      openTicket(callId),
      lock.releaseAfter(TICKET_LOCK_MS + 100),
    ]);

    expect(opened).toMatchObject({ outcome: 'ticket_opened', created: true });
    expect(limit).toBe(COMMIT_LIMIT_MS);
    expect(await rowsOf(callId)).toEqual({ orders: 0, tickets: 1 });
  });

  it('a callback ticket that waits too long leaves nothing behind, and the repeat opens it once', async () => {
    const callId = fakeProviderId('call_commit_ticket_busy');
    await quoteOf(callId);
    await guardTickets();
    await hold();

    expect(await openTicket(callId, 0)).toEqual({ unavailable: 'conversation_busy' });
    expect(await rowsOf(callId)).toEqual({ orders: 0, tickets: 0 });

    await holder.query('rollback');
    expect(await openTicket(callId)).toMatchObject({ outcome: 'ticket_opened', created: true });
    expect(await rowsOf(callId)).toEqual({ orders: 0, tickets: 1 });
  });
});
