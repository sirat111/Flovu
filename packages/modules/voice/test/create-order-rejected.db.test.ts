import { archiveDeliveryZone, setMenuItemAvailability, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallContext,
  type CheckCallDeps,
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
import {
  MAX_QUOTES_PER_CONVERSATION,
  OrderCheckAnswerSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// `create_order` nach dem Ja, wenn der Kern das Anlegen ablehnt (ADR 0070 Punkt 3): Seit dem Vorlesen ist ein Artikel
// nicht mehr verfuegbar, die Zone der Adresse gibt es nicht mehr, oder nach einer Preisaenderung ist die Grenze der
// Angebote des Gespraechs erreicht. Das ist erwartbar: eine Antwort `order_rejected` mit dem Code des Kerns, eigenem Satz
// und Uebergabe; angelegt wird nichts, und die Meldezeile nennt den Code als Klasse, nie einen Fehler. Echte Datenbank,
// Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 481';
const NAME = 'Testkund';
const OWNER = `user:${randomUUID()}`;
const STAFF = `user:${randomUUID()}`;
const POSTAL = '99981';

let migrator: DbClient;
let tenantId: string;
let categoryId: string;

function ctxOf(callId: string): CheckCallContext {
  return { callId, now: NOW, callerPhone: PHONE };
}

function deps(reports: OrderCheckReport[] = []): CheckCallDeps {
  let clock = 0;
  return {
    checks: tenantCheckPort(tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  };
}

async function answerOf(
  call: CheckCall,
  callId: string,
  given = deps(),
): Promise<OrderCheckAnswer> {
  const answer = await handleFunctionCall(call, ctxOf(callId), given);
  if ('unavailable' in answer) throw new Error('expected an answer');
  return answer;
}

function pickupArgs(item: OrderableItem, quantity = 1): Record<string, unknown> {
  return {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity }],
    contact_name: NAME,
  };
}

function deliveryArgs(item: OrderableItem): Record<string, unknown> {
  return {
    order_type: 'delivery',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
    contact_name: NAME,
    delivery_address: { street: 'Erfundene Gasse', house_number: '12', postal_code: POSTAL },
  };
}

async function quoteIdOf(callId: string, args: Record<string, unknown>): Promise<string> {
  const quoted = await answerOf({ name: 'quote_order', args }, callId);
  if (!quoted.ok || quoted.tool !== 'quote_order' || quoted.result.outcome !== 'ok') {
    throw new Error('kein Angebot');
  }
  return quoted.result.quote_id;
}

async function ordersOf(callId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from voice_calls where provider_call_id = $1 and order_id is not null`,
      [callId],
    );
    return res.rows[0]?.n ?? -1;
  });
}

async function newItem(name: string): Promise<OrderableItem> {
  return seedOrderableItem(migrator, tenantId, categoryId, { name, priceCents: 990 });
}

async function expectRejected(callId: string, quoteId: string, reason: string): Promise<void> {
  const reports: OrderCheckReport[] = [];
  const answer = await answerOf(
    { name: 'create_order', args: { quote_id: quoteId } },
    callId,
    deps(reports),
  );

  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  expect(answer).toMatchObject({
    ok: true,
    tool: 'create_order',
    result: { outcome: 'order_rejected', next_step: 'hand_to_human', reason },
    next_step: 'hand_to_human',
  });
  if (answer.ok) expect(answer.say.length).toBeGreaterThan(0);
  expect(reports).toEqual([
    expect.objectContaining({
      tool: 'create_order',
      outcome: 'order_rejected',
      error_class: reason,
    }),
  ]);
  expect(await ordersOf(callId)).toBe(0);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Ablehnung (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  categoryId = (await seedMenuTree(migrator, tenantId)).categoryId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('create_order when the core rejects the order', () => {
  it('a dish that became unavailable since the summary answers order_rejected item_unavailable', async () => {
    const item = await newItem('Pizza Ablehnung aus (erfunden)');
    const callId = fakeProviderId('call_rejected_item');
    const quoteId = await quoteIdOf(callId, pickupArgs(item));
    const switched = await withTenant(tenantId, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: item.itemId, available: false, role: 'annahme', actor: STAFF },
        { now: () => NOW },
      ),
    );
    expect(switched).toEqual({ ok: true, changed: true });

    await expectRejected(callId, quoteId, 'item_unavailable');
  });

  it('a delivery zone removed since the summary answers order_rejected outside_delivery_area', async () => {
    const item = await newItem('Pizza Ablehnung Zone (erfunden)');
    const zoneId = await seedDeliveryZone(migrator, tenantId, {
      name: 'Testviertel Ablehnung (erfunden)',
      postalCode: POSTAL,
    });
    const callId = fakeProviderId('call_rejected_zone');
    const quoteId = await quoteIdOf(callId, deliveryArgs(item));
    const archived = await withTenant(tenantId, (tx) =>
      archiveDeliveryZone(tx, { role: 'owner', actor: OWNER, zone_id: zoneId }, { now: () => NOW }),
    );
    expect(archived).toMatchObject({ ok: true });

    await expectRejected(callId, quoteId, 'outside_delivery_area');
  });

  it('a price change at the limit of quotes answers order_rejected quote_limit_reached', async () => {
    const item = await newItem('Pizza Ablehnung Grenze (erfunden)');
    const callId = fakeProviderId('call_rejected_limit');
    let last = '';
    for (let quantity = 1; quantity <= MAX_QUOTES_PER_CONVERSATION; quantity += 1) {
      last = await quoteIdOf(callId, pickupArgs(item, quantity));
    }
    const changed = await withTenant(tenantId, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: item.itemId,
          variant_prices: [{ variant_id: item.variantId, price_cents: 1090 }],
        },
        { now: () => NOW },
      ),
    );
    expect(changed).toEqual({ ok: true, changed: true });

    await expectRejected(callId, last, 'quote_limit_reached');
  });
});
