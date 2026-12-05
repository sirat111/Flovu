import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { fetchNextPrintJob, starCloudPrnt } from '@fluvo/module-printing';
import { unknownSessionCookie } from './helpers/auth-fixture.js';
import { amendQuantity } from './helpers/changed-bon-fixture.js';
import { deliverPendingEvents, endOrder, placePrintedOrder } from './helpers/printing-fixture.js';
import { cancelByStaff, printNextJob } from './helpers/reprint-fixture.js';
import {
  CUSTOMER_TEXTS,
  eventCountOf,
  NOW,
  printedOrder,
  read,
  revokePrinter,
  seedReprintRestaurant,
  send,
  type Answer,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';

// `POST /api/orders/:id/reprint-decision` (FA-11 3d, ADR 0022 Punkt 9): die Wahl aus dem Pflicht-Hinweis. Der Body
// trägt Wahl, Schlüssel und den gesehenen Hinweis (`notice_seq`, hier wie in der App aus dem Detail); ob ein Hinweis offen ist, den Grund und den gedruckten Betrag leitet der Server ab, die
// neue Summe liest der Kern-Befehl aus dem Kopf. Gewählt wird je Hinweis einmal: Ohne offenen Hinweis antwortet die
// Route `nothing_to_decide`. Genau ein `order.reprint_decision`. „Drucken“ fordert in derselben Transaktion den
// geänderten Bon an (ein `order.changed_bon_requested`, Schlüssel aus der ID der Wahl), mit denselben
// Vorab-Prüfungen wie dessen Route; scheitert das, bleibt auch die Wahl ungeschrieben. Eine Wiederholung mit demselben
// Schlüssel bekommt dieselbe Antwort, auch wenn der geänderte Bon inzwischen gedruckt ist. Gelesen als `fluvo_app`
// unter RLS. Erfundene Testdaten.

const OK = { ok: true };
// „Drucken“: Die Antwort nennt die Exemplare, die der Server angefordert hat.
const PRINTED_BOTH = { ok: true, copies: 'both' };
const LATER = new Date(NOW.getTime() + 5 * 60_000);
// Artikel 15,00 €, Liefergebühr 3,00 €.
const ONE = 1800;
const TWO = 3300;

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
}

describe('POST /api/orders/:id/reprint-decision', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function body(
    decision: 'printed' | 'driver_informed',
    key = `decision-route-${randomUUID()}`,
  ): Record<string, unknown> {
    return { decision, idempotency_key: key };
  }

  // Der Hinweis, den die Person gesehen hat: wie die App aus dem Detail. Ohne offenen Hinweis eine beliebige Nummer.
  async function seenSeq(f: ReprintRestaurant, orderId: string): Promise<number> {
    const detail = await read(`/api/orders/${orderId}`, f.session.cookie);
    const notice: unknown =
      typeof detail.json === 'object' && detail.json !== null
        ? Reflect.get(detail.json, 'reprint_notice')
        : undefined;
    const seq: unknown =
      typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : undefined;
    return typeof seq === 'number' ? seq : 1;
  }

  async function decide(
    f: ReprintRestaurant,
    orderId: string,
    payload: Record<string, unknown>,
    lines?: string[],
  ): Promise<Answer> {
    const seen = 'notice_seq' in payload ? {} : { notice_seq: await seenSeq(f, orderId) };
    return send(`/api/orders/${orderId}/reprint-decision`, {
      headers: { cookie: f.session.cookie },
      payload: { ...payload, ...seen },
      ...(lines === undefined ? {} : { lines }),
    });
  }

  async function eventsOf(tenantId: string, orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, actor, payload from order_events
          where order_id = $1
            and type in ('order.reprint_decision', 'order.changed_bon_requested')
          order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function changedJobsOf(tenantId: string, orderId: string): Promise<readonly string[]> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ copy_label: string }>(
        `select copy_label from print_jobs where order_id = $1 and bon_type = 'changed'
          order by copy_label`,
        [orderId],
      );
      return res.rows.map((row) => row.copy_label);
    });
  }

  function printerOf(f: ReprintRestaurant): string {
    if (f.printer === null) throw new Error('test: no printer');
    return f.printer;
  }

  // Lieferung, beide Exemplare gedruckt, danach auf Menge 2 geändert (Fassung 2).
  async function printedAndAmended(f: ReprintRestaurant): Promise<string> {
    const orderId = await printedOrder(f, 'delivery');
    await amendQuantity(f.restaurant, orderId, 2, LATER);
    return orderId;
  }

  describe('a decision', () => {
    it('driver informed: one event with the totals of the server and the reason, no bon', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);

      const res = await decide(f, orderId, body('driver_informed'));

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual(OK);
      expect(await eventsOf(f.tenantId, orderId)).toEqual([
        {
          type: 'order.reprint_decision',
          actor: f.session.actor,
          payload: {
            decision: 'driver_informed',
            from_total_cents: ONE,
            to_total_cents: TWO,
            reason: 'amount',
          },
        },
      ]);
    });

    it('print: the decision and the changed bon of the current revision; after dispatch both copies', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);

      const res = await decide(f, orderId, body('printed'));

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual(PRINTED_BOTH);
      expect(await eventsOf(f.tenantId, orderId)).toEqual([
        {
          type: 'order.reprint_decision',
          actor: f.session.actor,
          payload: {
            decision: 'printed',
            from_total_cents: ONE,
            to_total_cents: TWO,
            reason: 'amount',
          },
        },
        { type: 'order.changed_bon_requested', actor: f.session.actor, payload: { revision: 2 } },
      ]);
      await deliverPendingEvents(f.tenantId, LATER);
      expect(await changedJobsOf(f.tenantId, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('a double tap: same answer, one decision, one changed bon, also after the changed bon printed', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const payload = body('printed');
      expect((await decide(f, orderId, payload)).json).toEqual(PRINTED_BOTH);
      await deliverPendingEvents(f.tenantId, LATER);
      await printNextJob(f.tenantId, printerOf(f), LATER);
      await printNextJob(f.tenantId, printerOf(f), LATER);

      const again = await decide(f, orderId, payload);

      expect(again.statusCode).toBe(200);
      expect(again.json).toEqual(PRINTED_BOTH);
      await deliverPendingEvents(f.tenantId, LATER);
      expect((await eventsOf(f.tenantId, orderId)).map((event) => event.type)).toEqual([
        'order.reprint_decision',
        'order.changed_bon_requested',
      ]);
      expect(await changedJobsOf(f.tenantId, orderId)).toEqual(['fahrer_kunde', 'station']);
    });

    it('the same key with the other decision: 409 replay_mismatch, nothing more written', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const key = `decision-route-${randomUUID()}`;
      await decide(f, orderId, body('driver_informed', key));

      const other = await decide(f, orderId, body('printed', key));

      expect(other.statusCode).toBe(409);
      expect(other.json).toEqual({ ok: false, error: 'replay_mismatch' });
      expect(await eventsOf(f.tenantId, orderId)).toHaveLength(1);
    });

    it('the changed bon is keyed by the decision event, not by anything the client sent', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);

      await decide(f, orderId, body('printed'));

      const keys = await runAsTenant(reader, f.tenantId, async () => {
        const res = await reader.query<{ decision_id: string; bon_key: string }>(
          `select d.id as decision_id, b.idempotency_key as bon_key
             from order_events d
             join order_events b on b.order_id = d.order_id and b.type = 'order.changed_bon_requested'
            where d.order_id = $1 and d.type = 'order.reprint_decision'`,
          [orderId],
        );
        return res.rows;
      });
      expect(keys).toHaveLength(1);
      expect(keys[0]?.bon_key).toBe(`reprint-decision:${keys[0]?.decision_id}`);
    });

    it('decided once: a second choice with a new key is nothing_to_decide, the same key stays idempotent', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const first = body('driver_informed');
      expect((await decide(f, orderId, first)).json).toEqual(OK);

      const other = await decide(f, orderId, body('printed'));
      const same = await decide(f, orderId, body('driver_informed'));
      const repeat = await decide(f, orderId, first);

      expect(other.statusCode).toBe(409);
      expect(other.json).toEqual({ ok: false, error: 'nothing_to_decide' });
      expect(same.json).toEqual({ ok: false, error: 'nothing_to_decide' });
      expect(repeat.statusCode).toBe(200);
      expect(repeat.json).toEqual(OK);
      expect((await eventsOf(f.tenantId, orderId)).map((event) => event.type)).toEqual([
        'order.reprint_decision',
      ]);
    });

    it('a new change of the amount after the decision opens a new notice, and it can be decided', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      await decide(f, orderId, body('driver_informed'));
      await amendQuantity(f.restaurant, orderId, 3, LATER);

      const res = await decide(f, orderId, body('driver_informed'));

      expect(res.json).toEqual(OK);
      expect((await eventsOf(f.tenantId, orderId)).map((event) => event.payload)).toEqual([
        expect.objectContaining({ from_total_cents: ONE, to_total_cents: TWO }),
        // Der Fahrer kennt nach der ersten Wahl schon den neuen Betrag: Daran misst der zweite Hinweis.
        expect.objectContaining({ from_total_cents: TWO, to_total_cents: 4800, reason: 'amount' }),
      ]);
    });

    it('driver informed needs no printer', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      await revokePrinter(migrator, f);

      expect((await decide(f, orderId, body('driver_informed'))).json).toEqual(OK);
    });
  });

  describe('refusals write nothing', () => {
    async function expectRefused(
      f: ReprintRestaurant,
      orderId: string,
      payload: Record<string, unknown>,
      error: string,
    ): Promise<void> {
      const before = await eventCountOf(reader, f.tenantId);

      const res = await decide(f, orderId, payload);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error });
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
    }

    it('nothing_to_decide: no bon on paper yet', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body('driver_informed'), 'nothing_to_decide');
    });

    it('nothing_to_decide: printed, but neither amount nor address changed', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'delivery');
      await amendQuantity(f.restaurant, orderId, 1, LATER);

      await expectRefused(f, orderId, body('printed'), 'nothing_to_decide');
    });

    it('nothing_to_decide: a pickup order never has a notice', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedOrder(f, 'pickup');
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body('driver_informed'), 'nothing_to_decide');
    });

    it('no_printer: print chosen, but the only printer is revoked', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      await revokePrinter(migrator, f);

      await expectRefused(f, orderId, body('printed'), 'no_printer');
    });

    it('changed_bon_copy_busy: print chosen while the driver copy is fetched and unconfirmed', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await placePrintedOrder(f.restaurant, 'delivery', NOW);
      const printer = printerOf(f);
      await printNextJob(f.tenantId, printer, NOW);
      await withTenant(f.tenantId, (tx) =>
        fetchNextPrintJob(tx, { tenant_id: f.tenantId, device_id: printer }, starCloudPrnt, NOW),
      );
      await amendQuantity(f.restaurant, orderId, 2, LATER);

      await expectRefused(f, orderId, body('printed'), 'changed_bon_copy_busy');
    });

    it('order_cancelled: print chosen for an order cancelled meanwhile, its own refusal', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const seen = await seenSeq(f, orderId);
      await cancelByStaff(f.tenantId, orderId, LATER);

      await expectRefused(f, orderId, { ...body('printed'), notice_seq: seen }, 'order_cancelled');
    });

    it('order_cancelled: driver informed chosen for an order cancelled meanwhile', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const seen = await seenSeq(f, orderId);
      await cancelByStaff(f.tenantId, orderId, LATER);

      await expectRefused(
        f,
        orderId,
        { ...body('driver_informed'), notice_seq: seen },
        'order_cancelled',
      );
    });

    it.each(['printed', 'driver_informed'] as const)(
      'order_ended: %s chosen for an order delivered meanwhile, its own refusal before nothing_to_decide',
      async (decision) => {
        const f = await seedReprintRestaurant(migrator);
        const orderId = await printedAndAmended(f);
        const seen = await seenSeq(f, orderId);
        await endOrder(f.restaurant, orderId, 'delivered', LATER);

        await expectRefused(f, orderId, { ...body(decision), notice_seq: seen }, 'order_ended');
      },
    );

    it('a choice recorded before the cancellation stays idempotent with its key', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const payload = { ...body('driver_informed'), notice_seq: await seenSeq(f, orderId) };
      expect((await decide(f, orderId, payload)).json).toEqual(OK);
      await cancelByStaff(f.tenantId, orderId, LATER);

      const again = await decide(f, orderId, payload);

      expect(again.statusCode).toBe(200);
      expect(again.json).toEqual(OK);
    });

    it('the client cannot send a total or a reason: 400', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);
      const before = await eventCountOf(reader, f.tenantId);

      const answers = await Promise.all([
        decide(f, orderId, { ...body('printed'), from_total_cents: 1 }),
        decide(f, orderId, { ...body('printed'), to_total_cents: 1 }),
        decide(f, orderId, { ...body('printed'), reason: 'amount' }),
        decide(f, orderId, { ...body('printed'), reason: 'Umzugsweg 9 (erfunden)' }),
      ]);

      expect(answers.map((answer) => answer.statusCode)).toEqual([400, 400, 400, 400]);
      expect(await eventCountOf(reader, f.tenantId)).toBe(before);
    });

    it('an unknown and a malformed id answer the same 404', async () => {
      const f = await seedReprintRestaurant(migrator);

      const unknown = await decide(f, randomUUID(), body('driver_informed'));
      const malformed = await decide(f, 'keine-bestellung', body('driver_informed'));

      expect(unknown.statusCode).toBe(404);
      expect(malformed.statusCode).toBe(404);
      expect(unknown.json).toEqual(malformed.json);
    });

    it('without a session: 401 and no event', async () => {
      const f = await seedReprintRestaurant(migrator);
      const orderId = await printedAndAmended(f);

      const res = await send(`/api/orders/${orderId}/reprint-decision`, {
        headers: { cookie: unknownSessionCookie() },
        payload: body('printed'),
      });

      expect(res.statusCode).toBe(401);
      expect(await eventsOf(f.tenantId, orderId)).toEqual([]);
    });
  });

  it('two restaurants: B on a cancelled order of A gets the 404 of an unknown id; A gets order_cancelled', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedAndAmended(a);
    const seen = await seenSeq(a, orderA);
    await cancelByStaff(a.tenantId, orderA, LATER);

    const foreign = await decide(b, orderA, { ...body('printed'), notice_seq: seen });
    const unknown = await decide(b, randomUUID(), { ...body('printed'), notice_seq: seen });
    const own = await decide(a, orderA, { ...body('printed'), notice_seq: seen });

    expect(foreign.statusCode).toBe(404);
    expect(foreign.json).toEqual(unknown.json);
    expect(own.json).toEqual({ ok: false, error: 'order_cancelled' });
  });

  it('two restaurants: B on a delivered order of A gets the 404 of an unknown id; A gets order_ended', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedAndAmended(a);
    const seen = await seenSeq(a, orderA);
    await endOrder(a.restaurant, orderA, 'delivered', LATER);

    const foreign = await decide(b, orderA, { ...body('printed'), notice_seq: seen });
    const unknown = await decide(b, randomUUID(), { ...body('printed'), notice_seq: seen });
    const own = await decide(a, orderA, { ...body('printed'), notice_seq: seen });

    expect(foreign.statusCode).toBe(404);
    expect(foreign.json).toEqual(unknown.json);
    expect(own.json).toEqual({ ok: false, error: 'order_ended' });
  });

  it('two restaurants: B on an order of A gets the 404 of an unknown id, A gets no event', async () => {
    const a = await seedReprintRestaurant(migrator);
    const b = await seedReprintRestaurant(migrator);
    const orderA = await printedAndAmended(a);
    await printedAndAmended(b);

    const res = await decide(b, orderA, body('printed'));
    const unknown = await decide(b, randomUUID(), body('printed'));

    expect(res.statusCode).toBe(404);
    expect(res.json).toEqual(unknown.json);
    expect(await eventsOf(a.tenantId, orderA)).toEqual([]);
  });

  it('neither answer nor log carries the name or phone number of the customer', async () => {
    const f = await seedReprintRestaurant(migrator);
    const orderId = await printedAndAmended(f);
    const lines: string[] = [];

    const res = await decide(f, orderId, body('printed'), lines);

    expect(res.statusCode).toBe(200);
    for (const text of CUSTOMER_TEXTS) {
      expect(res.text).not.toContain(text);
      expect(lines.join('\n')).not.toContain(text);
    }
  });
});
