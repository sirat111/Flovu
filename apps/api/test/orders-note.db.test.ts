import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CreateOrderResultSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `POST /api/orders/:id/note` → changeOrderNote. Die ID steht im Pfad, die Notiz nur im Body, Rolle und
// Akteur kommen aus der Sitzung. Der Body ist strict. Fremd, unbekannt und ungueltige ID antworten gleich.
// Weder Log noch Antwort tragen den Text (Regel 8), geprueft mit Werten ohne Hex-Zeichen, die nicht
// zufaellig in einer ID oder Zeit stecken.

// Dienstag, 12:00 Berlin: im Oeffnungsfenster.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

const OWN_HOST = 'tablet.erfunden';
const FOREIGN_ORIGIN = 'https://angreifer.erfunden';
const OLD_NOTE = 'Alter Zuruf Route (erfunden)';
const NOTE = 'Klingel kaputt Route (erfunden)';
const OTHER_NOTE = 'Hof Route (erfunden)';
const NOTES = [OLD_NOTE, NOTE, OTHER_NOTE];
const PRICE = 1500;

interface Fixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface Answer {
  readonly statusCode: number;
  readonly text: string;
  readonly json: unknown;
}

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('POST /api/orders/:id/note', () => {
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

  async function seedFixture(role: 'owner' | 'annahme' = 'annahme'): Promise<Fixture> {
    const session = await seedSignedInSession(migrator, { role, now: NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      { priceCents: PRICE },
    );
    return { session, tenantId: session.tenantId, itemId, variantId };
  }

  async function request(
    method: 'GET' | 'POST',
    url: string,
    opts: {
      readonly payload?: Record<string, unknown>;
      readonly headers?: Record<string, string>;
      readonly lines?: string[];
    } = {},
  ): Promise<Answer> {
    const app = buildApp({
      deps,
      ...(opts.lines === undefined ? {} : { log: collectingLog(opts.lines) }),
    });
    try {
      const res = await app.inject({
        method,
        url,
        ...(opts.headers === undefined ? {} : { headers: opts.headers }),
        ...(opts.payload === undefined ? {} : { payload: opts.payload }),
      });
      let json: unknown = null;
      try {
        json = res.json();
      } catch {
        // Eine Antwort ohne JSON bleibt `null`; der Test prueft dann den Status.
        json = null;
      }
      return { statusCode: res.statusCode, text: res.body, json };
    } finally {
      await app.close();
    }
  }

  async function createOrder(f: Fixture): Promise<string> {
    const res = await request('POST', '/api/orders', {
      headers: { cookie: f.session.cookie },
      payload: {
        order_type: 'pickup',
        idempotency_key: `route-note-${randomUUID()}`,
        items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        note: OLD_NOTE,
      },
    });
    expect(res.statusCode).toBe(201);
    const parsed = CreateOrderResultSchema.parse(res.json);
    if (!parsed.ok) throw new Error(`Bestellung nicht angelegt: ${parsed.error}`);
    return parsed.order_id;
  }

  function body(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { idempotency_key: `route-note-${randomUUID()}`, note: NOTE, ...extra };
  }

  function change(
    f: Fixture,
    orderId: string,
    payload: Record<string, unknown> = body(),
    lines?: string[],
  ): Promise<Answer> {
    return request('POST', `/api/orders/${orderId}/note`, {
      headers: { cookie: f.session.cookie },
      payload,
      ...(lines === undefined ? {} : { lines }),
    });
  }

  async function stateOf(tenantId: string, orderId: string) {
    return runAsTenant(reader, tenantId, async () => {
      const details = await reader.query<{ note: string | null }>(
        `select note from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string; actor: string; payload: unknown }>(
        `select type, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return { note: details.rows[0]?.note, events: events.rows };
    });
  }

  it.each(['annahme', 'owner'] as const)(
    'the role %s changes it: 200 without the text, the actor comes from the session',
    async (role) => {
      const f = await seedFixture(role);
      const id = await createOrder(f);

      const res = await change(f, id);

      expect(res.statusCode).toBe(200);
      expect(res.json).toEqual({ ok: true, changed: true });
      const state = await stateOf(f.tenantId, id);
      expect(state.note).toBe(NOTE);
      expect(state.events[1]).toEqual({
        type: 'order.note_changed',
        actor: f.session.actor,
        payload: {},
      });
    },
  );

  it('the detail shows the new note, the history only the step', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await change(f, id);

    const detail = await request('GET', `/api/orders/${id}`, {
      headers: { cookie: f.session.cookie },
    });
    expect(OrderDetailSchema.parse(detail.json).customer?.note).toBe(NOTE);

    const history = await request('GET', `/api/orders/${id}/history`, {
      headers: { cookie: f.session.cookie },
    });
    expect(OrderHistoryResponseSchema.parse(history.json).entries.map((e) => e.type)).toEqual([
      'order.created',
      'order.note_changed',
    ]);
    for (const note of NOTES) expect(history.text).not.toContain(note);
  });

  it('null clears the note', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await change(f, id, body({ note: null }));

    expect(res.statusCode).toBe(200);
    expect((await stateOf(f.tenantId, id)).note).toBeNull();
  });

  it('a double tap: 200 changed:false, one event', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    const payload = body();

    await change(f, id, payload);
    const second = await change(f, id, payload);

    expect(second.statusCode).toBe(200);
    expect(second.json).toEqual({ ok: true, changed: false });
    expect((await stateOf(f.tenantId, id)).events).toHaveLength(2);
  });

  it('the same key with another text: 409 replay_mismatch without the text', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    const payload = body();
    await change(f, id, payload);

    const res = await change(f, id, { ...payload, note: OTHER_NOTE });

    expect(res.statusCode).toBe(409);
    expect(res.json).toEqual({ ok: false, error: 'replay_mismatch' });
    for (const note of NOTES) expect(res.text).not.toContain(note);
    expect((await stateOf(f.tenantId, id)).note).toBe(NOTE);
  });

  it('an ended order: 409 not_amendable', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);
    await request('POST', `/api/orders/${id}/advance`, {
      headers: { cookie: f.session.cookie },
      payload: { to: 'handed_over' },
    });

    const res = await change(f, id);

    expect(res.statusCode).toBe(409);
    expect(res.json).toEqual({ ok: false, error: 'not_amendable' });
    expect((await stateOf(f.tenantId, id)).note).toBe(OLD_NOTE);
  });

  it('401 without a session', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await request('POST', `/api/orders/${id}/note`, { payload: body() });

    expect(res.statusCode).toBe(401);
    expect((await stateOf(f.tenantId, id)).note).toBe(OLD_NOTE);
  });

  it('ADR 0037: a foreign origin is 403 even with a session', async () => {
    const f = await seedFixture();
    const id = await createOrder(f);

    const res = await request('POST', `/api/orders/${id}/note`, {
      headers: { host: OWN_HOST, origin: FOREIGN_ORIGIN, cookie: f.session.cookie },
      payload: body(),
    });

    expect(res.statusCode).toBe(403);
    expect((await stateOf(f.tenantId, id)).note).toBe(OLD_NOTE);
  });

  it.each<readonly [string, Record<string, unknown>]>([
    ['a blank note', { note: '   ' }],
    ['a bidi override in the note', { note: 'Hof\u202Elinks' }],
    ['a zero width space in the note', { note: 'Hof\u200Blinks' }],
    ['a missing key', { idempotency_key: undefined }],
    ['a tenant', { tenant_id: randomUUID() }],
    ['a role', { role: 'owner' }],
    ['an actor', { actor: `user:${randomUUID()}` }],
    ['an order id', { order_id: randomUUID() }],
    ['an unknown field', { surprise: 1 }],
  ])('%s in the body answers 400, nothing is written', async (_label, extra) => {
    const f = await seedFixture();
    const id = await createOrder(f);
    const before = await stateOf(f.tenantId, id);

    const res = await change(f, id, body(extra));

    expect(res.statusCode).toBe(400);
    expect(res.json).toMatchObject({ error: 'invalid_input' });
    for (const note of NOTES) expect(res.text).not.toContain(note);
    expect(await stateOf(f.tenantId, id)).toEqual(before);
  });

  describe('two tenants', () => {
    it('404 is identical for a foreign, an unknown and a malformed id; B stays untouched', async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderB = await createOrder(b);

      const answers = [];
      for (const id of [orderB, randomUUID(), 'not-a-uuid']) {
        answers.push(await change(a, id));
      }

      for (const answer of answers) expect(answer.statusCode).toBe(404);
      expect(new Set(answers.map((answer) => answer.text)).size).toBe(1);
      expect(await stateOf(b.tenantId, orderB)).toMatchObject({ note: OLD_NOTE });

      // Positivkontrolle: B nimmt dieselbe Aenderung an.
      expect((await change(b, orderB)).statusCode).toBe(200);
    });

    it("B with a key of its own on A's order: 404, not an error", async () => {
      const a = await seedFixture();
      const b = await seedFixture();
      const orderA = await createOrder(a);
      const orderB = await createOrder(b);
      const payload = body();
      expect((await change(b, orderB, payload)).statusCode).toBe(200);

      const res = await change(b, orderA, payload);

      expect(res.statusCode).toBe(404);
      expect((await stateOf(a.tenantId, orderA)).note).toBe(OLD_NOTE);
    });
  });

  describe('the log', () => {
    it('changing and rejecting log method, route pattern and status, never the text', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const lines: string[] = [];
      const payload = body();

      expect((await change(f, id, payload, lines)).statusCode).toBe(200);
      expect((await change(f, id, { ...payload, note: OTHER_NOTE }, lines)).statusCode).toBe(409);
      expect((await change(f, id, body({ note: '  ' }), lines)).statusCode).toBe(400);

      const log = lines.join('\n');
      expect(log).toContain('/api/orders/:id/note');
      for (const note of NOTES) expect(log).not.toContain(note);
    });

    // Ein echter Serverfehler muss auffindbar sein: Tenant und Bestellung stehen im Log, der Text nicht.
    // Ausgeloest von einem Trigger nur fuer diese eine Bestellung, dessen Meldung den Text traegt.
    it('a database error while writing logs the ids and no text', async () => {
      const f = await seedFixture();
      const id = await createOrder(f);
      const fn = `fail_note_${id.replace(/-/g, '')}`;
      await migrator.query(`
        create function ${fn}() returns trigger language plpgsql as $$
        begin raise exception 'abgelehnt: %', new.note; end $$`);
      await migrator.query(`
        create trigger ${fn} before insert or update on order_customer_details for each row
        when (new.order_id = '${id}'::uuid) execute function ${fn}()`);
      try {
        const lines: string[] = [];

        const res = await change(f, id, body(), lines);

        expect(res.statusCode).toBe(500);
        for (const note of NOTES) expect(res.text).not.toContain(note);
        const log = lines.join('\n');
        expect(log).toContain('"event":"change_order_note_failed"');
        expect(log).toContain(`"tenant_id":"${f.tenantId}"`);
        expect(log).toContain(`"order_id":"${id}"`);
        for (const note of NOTES) expect(log).not.toContain(note);
      } finally {
        await migrator.query(`drop trigger if exists ${fn} on order_customer_details`);
        await migrator.query(`drop function if exists ${fn}()`);
      }
    });

    it('a key reused on another order answers 409 idempotency_key_reused without the text', async () => {
      const f = await seedFixture();
      const one = await createOrder(f);
      const two = await createOrder(f);
      const key = `route-cross-${randomUUID()}`;
      await change(f, one, body({ idempotency_key: key }));
      const lines: string[] = [];

      const res = await change(f, two, body({ idempotency_key: key }), lines);

      expect(res.statusCode).toBe(409);
      expect(res.json).toEqual({ ok: false, error: 'idempotency_key_reused' });
      for (const note of NOTES) expect(res.text).not.toContain(note);
      const log = lines.join('\n');
      expect(log).toContain('"statusCode":409');
      for (const note of NOTES) expect(log).not.toContain(note);
      expect((await stateOf(f.tenantId, two)).note).toBe(OLD_NOTE);
    });
  });
});
