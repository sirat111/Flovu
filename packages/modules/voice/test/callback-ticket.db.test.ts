import { withTenant } from '@fluvo/db';
import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  recordCallEndedDiscardingQuotes,
  tenantCheckPort,
  type CheckCallContext,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { OrderCheckAnswer, OrderCheckReport } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Rueckruf-Zettel und Einwilligung ueber den Port eines Restaurants (ADR 0074): Der Zettel haengt am Anruf, der Anruf
// bekommt `escalated`, solange keine Bestellung an ihm haengt, und eine spaetere Bestellung kommt auf den Zettel. Die
// uebermittelte Rufnummer geht der genannten vor. Auch nach dem Gespraechsende entsteht er noch. Eine fremde Anruf-ID
// ergibt keinen Zettel. „Adresse merken?" zaehlt nur mit klarem Ja, uebermittelter Nummer und bekannter Fassung der
// Frage; sonst entsteht die Bestellung ohne Eintrag. Echte Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const NAME = 'Testkund';
const POSTAL = '99982';
// Die Nummer, die ein Gast mit unterdrueckter Rufnummer nennt.
const SPOKEN_PHONE = '+49 30 23125 765';

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
}

let migrator: DbClient;
let a: Shop;
let b: Shop;

async function shopOf(name: string): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  await seedDeliveryZone(migrator, tenantId, {
    name: 'Zettelviertel (erfunden)',
    postalCode: POSTAL,
    deliveryFeeCents: 0,
    minOrderCents: 0,
  });
  const tree = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Pizza Zettel (erfunden)',
    priceCents: 990,
  });
  return { tenantId, item };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await shopOf('Test-Pizzeria Port Zettel A (erfunden)');
  b = await shopOf('Test-Pizzeria Port Zettel B (erfunden)');
});

afterAll(async () => {
  await closeQuietly(migrator);
});

async function call(
  shop: Shop,
  name: string,
  args: unknown,
  ctx: CheckCallContext,
  reports: OrderCheckReport[] = [],
): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall({ name, args }, ctx, {
    checks: tenantCheckPort(shop.tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => 1,
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  });
  if ('unavailable' in answer) throw new Error('expected an answer');
  return answer;
}

function ctxOf(callId: string, callerPhone: string | null = '+49 30 23125 751'): CheckCallContext {
  return { callId, now: NOW, callerPhone };
}

type TicketRow = {
  reason: string;
  callback_phone: string | null;
  draft: unknown;
  order_id: string | null;
};
type CallRow = { outcome: string | null; order_id: string | null };

async function ticketsOf(shop: Shop, callId: string): Promise<readonly TicketRow[]> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<TicketRow>(
      `select t.reason, t.callback_phone, t.draft, t.order_id
         from callback_tickets t join voice_calls c on c.id = t.conversation_ref
        where c.provider_call_id = $1`,
      [callId],
    );
    return res.rows;
  });
}

async function callOf(shop: Shop, callId: string): Promise<CallRow | undefined> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<CallRow>(
      `select outcome, order_id from voice_calls where provider_call_id = $1`,
      [callId],
    );
    return res.rows[0];
  });
}

async function end(shop: Shop, callId: string): Promise<void> {
  const result = await recordCallEndedDiscardingQuotes(shop.tenantId, {
    kind: 'call_ended',
    provider_agent_id: fakeProviderId('agent_ticket_end'),
    end_reason: { kind: 'normal', code: 'caller_hangup' },
    provider: 'retell',
    provider_call_id: callId,
    started_at: NOW,
    ended_at: new Date(NOW.getTime() + 60_000),
    duration_seconds: 60,
  });
  expect(result.ok).toBe(true);
}

async function quoteIdOf(
  shop: Shop,
  ctx: CheckCallContext,
  orderType: 'pickup' | 'delivery' = 'pickup',
): Promise<string> {
  const answer = await call(
    shop,
    'quote_order',
    {
      order_type: orderType,
      items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }],
      contact_name: NAME,
      ...(orderType === 'delivery'
        ? {
            delivery_address: {
              street: 'Erfundene Gasse',
              house_number: '12',
              postal_code: POSTAL,
            },
            ...(ctx.callerPhone === null ? { contact_phone: SPOKEN_PHONE } : {}),
          }
        : {}),
    },
    ctx,
  );
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error('kein Angebot');
  }
  return answer.result.quote_id;
}

const OPENED_YES = { ok: true, result: { has_callback_number: 'ja' } };

describe('escalate_to_human through the port of a restaurant', () => {
  it('opens one ticket per call with the transmitted number, and marks the call', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_one'));
    const args = { reason: 'discount', callback_phone: '+49 30 23125 759' };
    expect(await call(a, 'escalate_to_human', args, ctx)).toMatchObject(OPENED_YES);
    expect(await call(a, 'escalate_to_human', { reason: 'other' }, ctx)).toMatchObject(OPENED_YES);

    expect(await ticketsOf(a, ctx.callId)).toEqual([
      { reason: 'discount', callback_phone: ctx.callerPhone, draft: null, order_id: null },
    ]);
    expect(await callOf(a, ctx.callId)).toEqual({ outcome: 'escalated', order_id: null });
    await end(a, ctx.callId);
    expect(await callOf(a, ctx.callId)).toMatchObject({ outcome: 'escalated' });
  });

  it('uses the number the caller said only when none was transmitted', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_spoken'), null);
    const args = { reason: 'other', callback_phone: '030 23125 752' };
    expect(await call(a, 'escalate_to_human', args, ctx)).toMatchObject(OPENED_YES);
    expect(await ticketsOf(a, ctx.callId)).toMatchObject([{ callback_phone: '030 23125 752' }]);

    // Eine uebermittelte Kennung, die niemand waehlen kann, verdraengt die genannte Nummer nicht.
    const unusable = ctxOf(fakeProviderId('call_ticket_unusable'), '+49');
    expect(await call(a, 'escalate_to_human', args, unusable)).toMatchObject(OPENED_YES);
    expect(await ticketsOf(a, unusable.callId)).toMatchObject([
      { callback_phone: '030 23125 752' },
    ]);

    const silent = ctxOf(fakeProviderId('call_ticket_silent'), null);
    expect(await call(a, 'escalate_to_human', { reason: 'other' }, silent)).toMatchObject({
      ok: true,
      result: { has_callback_number: 'nein' },
    });
    expect(await ticketsOf(a, silent.callId)).toMatchObject([{ callback_phone: null }]);
  });

  it('a second call adds the number the caller names later', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_later'), null);
    await call(a, 'escalate_to_human', { reason: 'other' }, ctx);
    const reports: OrderCheckReport[] = [];
    const args = { reason: 'other', callback_phone: '030 23125 753' };
    expect(await call(a, 'escalate_to_human', args, ctx, reports)).toMatchObject(OPENED_YES);
    expect(await ticketsOf(a, ctx.callId)).toMatchObject([{ callback_phone: '030 23125 753' }]);
    expect(reports).toEqual([expect.objectContaining({ flag: 'ticket_number_added' })]);
  });

  it('opens the ticket after the end of the call too', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_late'));
    await end(a, ctx.callId);
    expect(await call(a, 'escalate_to_human', { reason: 'technical' }, ctx)).toMatchObject(
      OPENED_YES,
    );
    expect(await ticketsOf(a, ctx.callId)).toHaveLength(1);
    expect(await callOf(a, ctx.callId)).toMatchObject({ outcome: 'escalated' });
  });

  it('the order comes onto the ticket, whichever came first', async () => {
    const before = ctxOf(fakeProviderId('call_ticket_then_order'));
    const quote = await quoteIdOf(a, before);
    await call(a, 'escalate_to_human', { reason: 'other' }, before);
    expect((await ticketsOf(a, before.callId))[0]?.draft).toMatchObject({ order_type: 'pickup' });
    expect(await call(a, 'create_order', { quote_id: quote }, before)).toMatchObject({
      result: { outcome: 'ordered' },
    });

    const after = ctxOf(fakeProviderId('call_order_then_ticket'));
    await call(a, 'create_order', { quote_id: await quoteIdOf(a, after) }, after);
    await call(a, 'escalate_to_human', { reason: 'change_or_cancel' }, after);

    for (const ctx of [before, after]) {
      const row = await callOf(a, ctx.callId);
      expect(row?.outcome).toBe('ordered');
      expect(await ticketsOf(a, ctx.callId)).toMatchObject([
        { draft: null, order_id: row?.order_id },
      ]);
    }
  });

  it('the call of another restaurant opens no ticket and changes nothing there', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_foreign'));
    await quoteIdOf(a, ctx);
    expect(await call(b, 'escalate_to_human', { reason: 'other' }, ctx)).toMatchObject({
      ok: false,
      error: 'check_failed',
    });
    expect(await ticketsOf(a, ctx.callId)).toEqual([]);
    expect(await ticketsOf(b, ctx.callId)).toEqual([]);
    expect(await callOf(a, ctx.callId)).toEqual({ outcome: null, order_id: null });
  });

  it('a locked call is busy, without a ticket', async () => {
    const ctx = ctxOf(fakeProviderId('call_ticket_busy'));
    await quoteIdOf(a, ctx);
    const result = await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query('select 1 from voice_calls where provider_call_id = $1 for update', [
        ctx.callId,
      ]);
      return tenantCheckPort(a.tenantId).openCallbackTicket({ reason: 'other' }, ctx);
    });
    expect(result).toEqual({ unavailable: 'conversation_busy' });
    expect(await ticketsOf(a, ctx.callId)).toEqual([]);
  });
});

describe('create_order: remember the address on the phone', () => {
  interface Remembered {
    readonly entries: number;
    readonly consents: readonly unknown[];
    readonly reports: readonly OrderCheckReport[];
  }

  async function orderWith(
    consent: Record<string, unknown>,
    phone: string | null,
    phoneKey: string,
    orderType: 'pickup' | 'delivery' = 'delivery',
  ): Promise<Remembered> {
    const ctx = ctxOf(fakeProviderId('call_consent'), phone);
    const reports: OrderCheckReport[] = [];
    const quoteId = await quoteIdOf(a, ctx, orderType);
    const answer = await call(a, 'create_order', { quote_id: quoteId, ...consent }, ctx, reports);
    expect(answer).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
    const orderId = (await callOf(a, ctx.callId))?.order_id;
    return withTenant(a.tenantId, async () =>
      runAsTenant(migrator, a.tenantId, async () => {
        const entries = await migrator.query('select 1 from customers where phone_key = $1', [
          phoneKey,
        ]);
        const consents = await migrator.query<{ payload: unknown }>(
          `select payload from order_events where order_id = $1 and type = 'consent.recorded'`,
          [orderId],
        );
        return {
          entries: entries.rows.length,
          consents: consents.rows.map((row) => row.payload),
          reports,
        };
      }),
    );
  }

  it.each([2, '2'])(
    'a clear yes with the known version (%j) creates the entry',
    async (version) => {
      const last = typeof version === 'number' ? '761' : '762';
      const result = await orderWith(
        { remember_customer: 'ja', consent_text_version: version },
        `+49 30 23125 ${last}`,
        `493023125${last}`,
      );
      expect(result.entries).toBe(1);
      expect(result.consents).toEqual([
        expect.objectContaining({ answer: 'yes', question_version: 2 }),
      ]);
      expect(result.reports[0]).not.toHaveProperty('flag');
    },
  );

  it('a no is recorded without an entry', async () => {
    const result = await orderWith(
      { remember_customer: 'nein', consent_text_version: 2 },
      '+49 30 23125 763',
      '493023125763',
    );
    expect(result.entries).toBe(0);
    expect(result.consents).toEqual([
      { question: 'remember_customer', question_version: 2, answer: 'no' },
    ]);
  });

  it.each([
    ['unclear', { remember_customer: 'unklar', consent_text_version: 2 }, false],
    ['empty', { remember_customer: '', consent_text_version: 2 }, false],
    ['missing', {}, false],
    ['the wrong type', { remember_customer: true, consent_text_version: 2 }, true],
    ['another spelling', { remember_customer: 'Ja, gern', consent_text_version: 2 }, true],
    ['a yes without a version', { remember_customer: 'ja' }, true],
    ['a yes to an unknown version', { remember_customer: 'ja', consent_text_version: 99 }, true],
    [
      'a yes to the question of the counter',
      { remember_customer: 'ja', consent_text_version: 1 },
      true,
    ],
  ])('%s: the order is created, nothing is remembered', async (_label, consent, flagged) => {
    const result = await orderWith(consent, '+49 30 23125 764', '493023125764');
    expect(result).toMatchObject({ entries: 0, consents: [] });
    expect(result.reports[0]?.flag).toBe(flagged ? 'consent_ignored' : undefined);
  });

  it('a yes on the phone never replaces the remembered address of that number', async () => {
    await runAsTenant(migrator, a.tenantId, () =>
      migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
            consent_logged_at, last_order_at)
         values (gen_random_uuid(), $1, '+49 30 23125 767', '493023125767', null, 'Altgasse (erfunden)', '1',
                 '99901', now(), now())`,
        [a.tenantId],
      ),
    );
    const yes = { remember_customer: 'ja', consent_text_version: 2 };
    const result = await orderWith(yes, '+49 30 23125 767', '493023125767');
    expect(result.consents).toEqual([
      { question: 'remember_customer', question_version: 2, answer: 'yes' },
    ]);
    const streets = await runAsTenant(migrator, a.tenantId, () =>
      migrator.query(`select street, house_number from customers where phone_key = '493023125767'`),
    );
    expect(streets.rows).toEqual([{ street: 'Altgasse (erfunden)', house_number: '1' }]);
  });

  it('a yes with a number only spoken, not transmitted, or on a pickup remembers nothing', async () => {
    const yes = { remember_customer: 'ja', consent_text_version: 2 };
    expect(await orderWith(yes, null, '493023125765')).toMatchObject({ entries: 0, consents: [] });
    expect(await orderWith(yes, '+49 30 23125 766', '493023125766', 'pickup')).toMatchObject({
      entries: 0,
      consents: [],
    });
  });
});
