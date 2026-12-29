import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  recordCallEndedDiscardingQuotes,
  tenantCheckPort,
  type CheckCall,
  type CheckCallDeps,
} from '@fluvo/module-voice';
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
  setLastSeenAt,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  INTAKE_DEVICE_SILENT_AFTER_MS,
  OrderCheckAnswerSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Eine Bestellung, die niemand sieht, sagt die KI nicht zu (ADR 0013): Hat sich seit zwei Minuten kein Annahme-Tablet
// gemeldet, entsteht weder ein Angebot noch eine Bestellung, die KI uebergibt. Meldet es sich wieder, geht es ohne
// Zutun weiter. Was schon angelegt ist, bleibt angelegt: Eine Wiederholung bekommt dieselbe Bestellung. Echte Datenbank,
// Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 482';
const FRESH = new Date(NOW.getTime() - INTAKE_DEVICE_SILENT_AFTER_MS + 1);
const SILENT = new Date(NOW.getTime() - INTAKE_DEVICE_SILENT_AFTER_MS);
const HANDED_OVER = {
  ok: true,
  result: { outcome: 'intake_unreachable', next_step: 'hand_to_human' },
  next_step: 'hand_to_human',
  say: 'Ich kann Ihre Bestellung gerade nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.',
};

let migrator: DbClient;

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
  readonly tablet: string;
}

async function newShop(lastSeenAt: Date | null): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Stille (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Pizza Stille (erfunden)',
    priceCents: 990,
  });
  return { tenantId, item, tablet: await seedIntakeTablet(migrator, tenantId, lastSeenAt) };
}

function seen(shop: Shop, lastSeenAt: Date | null): Promise<void> {
  return setLastSeenAt(migrator, shop.tenantId, shop.tablet, lastSeenAt);
}

function deps(shop: Shop, reports: OrderCheckReport[]): CheckCallDeps {
  let clock = 0;
  return {
    checks: tenantCheckPort(shop.tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  };
}

async function ask(
  shop: Shop,
  callId: string,
  call: CheckCall,
  reports: OrderCheckReport[] = [],
): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall(
    call,
    { callId, now: NOW, callerPhone: PHONE },
    deps(shop, reports),
  );
  if ('unavailable' in answer) throw new Error('expected an answer');
  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  return answer;
}

function quote(shop: Shop, callId: string, reports?: OrderCheckReport[]) {
  const items = [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }];
  const args = { order_type: 'pickup', items, contact_name: 'Testkund' };
  return ask(shop, callId, { name: 'quote_order', args }, reports);
}

function order(shop: Shop, callId: string, quoteId: string, reports?: OrderCheckReport[]) {
  return ask(shop, callId, { name: 'create_order', args: { quote_id: quoteId } }, reports);
}

function quoteIdOf(answer: OrderCheckAnswer): string {
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error('kein Angebot');
  }
  return answer.result.quote_id;
}

// Angebote (gueltig und ueberholt) und Bestellungen des Restaurants.
async function written(shop: Shop) {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<{ valid: number; superseded: number; orders: number }>(
      `select count(*) filter (where superseded_at is null)::int as valid,
              count(*) filter (where superseded_at is not null)::int as superseded,
              (select count(*)::int from orders where tenant_id = $1) as orders
         from order_quotes where tenant_id = $1`,
      [shop.tenantId],
    );
    return res.rows[0];
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('quote_order while no intake tablet shows a sign of life', () => {
  it.each([
    ['silent for two minutes', SILENT],
    ['never heard of', null],
  ])('saves nothing and hands over: tablet %s', async (_label, lastSeenAt) => {
    const shop = await newShop(lastSeenAt);
    const reports: OrderCheckReport[] = [];

    const answer = await quote(shop, fakeProviderId('call_silent_quote'), reports);

    expect(answer).toEqual({ ...HANDED_OVER, tool: 'quote_order' });
    expect(await written(shop)).toEqual({ valid: 0, superseded: 0, orders: 0 });
    // Erwartbar, also ohne Fehlerklasse.
    expect(reports).toEqual([
      { tool: 'quote_order', outcome: 'intake_unreachable', ms: 1, call_id: expect.any(String) },
    ]);
  });

  it('saves the quote as long as the last sign is younger than two minutes', async () => {
    const shop = await newShop(FRESH);
    expect(await quote(shop, fakeProviderId('call_fresh_quote'))).toMatchObject({
      result: { outcome: 'ok' },
    });
  });

  // Der Gast hat seine Bestellung geaendert: Das alte Angebot gilt auch dann nicht mehr, wenn kein neues entsteht.
  it('still makes the older quote of the call invalid', async () => {
    const shop = await newShop(FRESH);
    const callId = fakeProviderId('call_silent_older');
    const first = quoteIdOf(await quote(shop, callId));
    await seen(shop, SILENT);

    expect(await quote(shop, callId)).toMatchObject({ result: { outcome: 'intake_unreachable' } });
    expect(await written(shop)).toEqual({ valid: 0, superseded: 1, orders: 0 });
    await seen(shop, FRESH);
    expect(await order(shop, callId, first)).toMatchObject({
      result: { outcome: 'quote_superseded' },
    });
  });

  it('counts only the tablet of its own restaurant', async () => {
    const other = await newShop(FRESH);
    const shop = await newShop(SILENT);
    expect(await quote(shop, fakeProviderId('call_silent_foreign'))).toMatchObject({
      result: { outcome: 'intake_unreachable' },
    });
    expect(await quote(other, fakeProviderId('call_other'))).toMatchObject({
      result: { outcome: 'ok' },
    });
  });
});

describe('create_order after the tablet fell silent since the quote', () => {
  it('creates nothing, and creates the order from the same quote once the tablet is back', async () => {
    const shop = await newShop(FRESH);
    const callId = fakeProviderId('call_silent_order');
    const quoteId = quoteIdOf(await quote(shop, callId));
    await seen(shop, SILENT);
    const reports: OrderCheckReport[] = [];

    expect(await order(shop, callId, quoteId, reports)).toEqual({
      ...HANDED_OVER,
      tool: 'create_order',
    });
    expect(await written(shop)).toEqual({ valid: 1, superseded: 0, orders: 0 });
    expect(reports).toEqual([
      { tool: 'create_order', outcome: 'intake_unreachable', ms: 1, call_id: callId },
    ]);

    await seen(shop, FRESH);
    expect(await order(shop, callId, quoteId)).toMatchObject({ result: { outcome: 'ordered' } });
    expect(await written(shop)).toMatchObject({ orders: 1 });
  });

  // Retell wiederholt nach einem 503: Die Bestellung gibt es schon, eine Uebergabe hiesse „nicht bestellt“.
  it('answers a repetition with the order it already created, also after the end of the call', async () => {
    const shop = await newShop(FRESH);
    const callId = fakeProviderId('call_silent_repeat');
    const quoteId = quoteIdOf(await quote(shop, callId));
    const created = await order(shop, callId, quoteId);
    expect(created).toMatchObject({ result: { outcome: 'ordered' } });
    await seen(shop, SILENT);

    expect(await order(shop, callId, quoteId)).toEqual(created);
    const ended = await recordCallEndedDiscardingQuotes(shop.tenantId, {
      kind: 'call_ended',
      provider: 'retell',
      provider_call_id: callId,
      provider_agent_id: fakeProviderId('agent_silent'),
      started_at: new Date(NOW.getTime() - 60_000),
      ended_at: NOW,
      duration_seconds: 60,
      end_reason: { kind: 'normal', code: 'caller_hangup' },
    });
    expect(ended).toMatchObject({ ok: true, status: 'recorded' });
    expect(await order(shop, callId, quoteId)).toEqual(created);
    expect(await written(shop)).toMatchObject({ orders: 1 });
  });

  it('keeps the more precise answers: already ordered, unknown quote', async () => {
    const shop = await newShop(FRESH);
    const callId = fakeProviderId('call_silent_precise');
    const quoteId = quoteIdOf(await quote(shop, callId));
    await order(shop, callId, quoteId);
    await seen(shop, SILENT);
    const otherCall = fakeProviderId('call_silent_other');

    expect(await order(shop, callId, '0a11ce00-0000-4000-8000-0000000000d1')).toMatchObject({
      result: { outcome: 'already_ordered' },
    });
    expect(await order(shop, otherCall, quoteId)).toMatchObject({
      result: { outcome: 'quote_unknown' },
    });
  });
});
