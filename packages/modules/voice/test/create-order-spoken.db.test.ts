import { readTodayOrders, setMenuItemAvailability } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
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
import type { OrderCheckAnswer } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Was der Gast im Gespraech sagt, steht nach dem Ja an der Bestellung: sein Sonderwunsch als Notiz und, wenn keine
// Nummer uebermittelt wurde, die genannte Rufnummer. Faellt zwischen Vorlesen und Ja ein Gericht weg, nennt das naechste
// Angebot im selben Gespraech den Grund. Echte Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const SPOKEN = '030 23125 482';
const CALLER = '+49 30 23125 483';
const OWN = '+49 30 23125 484';
const POSTAL = '99983';
const STAFF = `user:${randomUUID()}`;

let migrator: DbClient;
let tenantId: string;
let categoryId: string;
let pizza: OrderableItem;

// Ein Gespraech: Alle Aufrufe teilen Anruf-Kennung, uebermittelte Nummer und Zaehler, wie an der Route.
function conversation(callerPhone: string | null) {
  const callId = fakeProviderId('call_spoken');
  const repeats = createCallRepeats().of(tenantId, callId);
  return async (name: CheckCall['name'], args: Record<string, unknown>) => {
    let clock = 0;
    const answer = await handleFunctionCall(
      { name, args },
      { callId, now: NOW, callerPhone },
      {
        checks: tenantCheckPort(tenantId),
        report: () => undefined,
        elapsedMs: () => (clock += 1),
        startedMs: 0,
        checkAnswer: checkAnswerBySchema,
        expired: () => false,
        repeats,
      },
    );
    if ('unavailable' in answer || !answer.ok) throw new Error('expected an answer');
    return answer;
  };
}

function deliveryArgs(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    order_type: 'delivery',
    items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 2 }],
    contact_name: 'Testkund',
    delivery_address: { street: 'Erfundene Gasse', house_number: '12', postal_code: POSTAL },
    ...extra,
  };
}

function quoteIdOf(answer: OrderCheckAnswer): string {
  if (!answer.ok || answer.tool !== 'quote_order' || answer.result.outcome !== 'ok') {
    throw new Error('expected a quote');
  }
  return answer.result.quote_id;
}

interface StoredCustomer {
  readonly order_id: string;
  readonly contact_phone: string | null;
  readonly note: string | null;
}

async function storedOf(quoteId: string): Promise<StoredCustomer> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<StoredCustomer>(
      `select d.order_id, d.contact_phone, d.note
         from orders o join order_customer_details d on d.order_id = o.id
        where o.idempotency_key = $1`,
      [`quote:${quoteId}`],
    );
    const [row] = res.rows;
    if (row === undefined) throw new Error('no order for this quote');
    return row;
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Gesagt (erfunden)' })).id;
  await runAsTenant(migrator, tenantId, () =>
    migrator.query('update tenants set phone = $1 where id = $2', ['030 23125 484', tenantId]),
  );
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  categoryId = (await seedMenuTree(migrator, tenantId)).categoryId;
  pizza = await seedOrderableItem(migrator, tenantId, categoryId, {
    name: 'Pizza Gesagt (erfunden)',
    priceCents: 990,
  });
  await seedDeliveryZone(migrator, tenantId, {
    name: 'Testviertel Gesagt (erfunden)',
    postalCode: POSTAL,
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('what the guest said is on the order', () => {
  it('keeps the special wish as the note, for a pickup and for a delivery', async () => {
    for (const args of [
      deliveryArgs({ note: 'bitte gut durchbacken' }),
      { ...deliveryArgs({ note: 'bitte gut durchbacken' }), order_type: 'pickup' },
    ]) {
      const call = conversation(CALLER);
      const quoteId = quoteIdOf(await call('quote_order', args));
      expect(await call('create_order', { quote_id: quoteId })).toMatchObject({
        result: { outcome: 'ordered' },
      });
      expect((await storedOf(quoteId)).note).toBe('bitte gut durchbacken');
    }
  });

  it('keeps the phone number the guest names when none was transmitted', async () => {
    const call = conversation(null);
    expect(await call('quote_order', deliveryArgs())).toMatchObject({
      result: { outcome: 'phone_missing', next_step: 'ask_phone' },
    });
    const quoteId = quoteIdOf(await call('quote_order', deliveryArgs({ contact_phone: SPOKEN })));
    await call('create_order', { quote_id: quoteId });

    expect((await storedOf(quoteId)).contact_phone).toBe(SPOKEN);
  });

  it('prefers the transmitted number over a named one, and says so', async () => {
    const call = conversation(CALLER);
    const quoted = await call('quote_order', deliveryArgs({ contact_phone: SPOKEN }));
    expect(JSON.stringify(quoted)).toContain('Rufnummer die, von der Sie anrufen');
    const quoteId = quoteIdOf(quoted);
    await call('create_order', { quote_id: quoteId });

    expect((await storedOf(quoteId)).contact_phone).toBe(CALLER);
  });

  it('keeps a named number for a pickup, too, without asking for one', async () => {
    const pickup = (extra: Record<string, unknown> = {}) => ({
      ...deliveryArgs(extra),
      order_type: 'pickup',
    });
    const call = conversation(null);
    const quoteId = quoteIdOf(await call('quote_order', pickup({ contact_phone: SPOKEN })));
    await call('create_order', { quote_id: quoteId });
    expect((await storedOf(quoteId)).contact_phone).toBe(SPOKEN);

    expect(await conversation(null)('quote_order', pickup())).toMatchObject({
      result: { outcome: 'ok' },
    });
  });

  it('takes the number of the restaurant itself, transmitted by a call diversion, for no number', async () => {
    const call = conversation(OWN);
    expect(await call('quote_order', deliveryArgs())).toMatchObject({
      result: { outcome: 'phone_missing', next_step: 'ask_phone' },
    });
    const delivery = quoteIdOf(await call('quote_order', deliveryArgs({ contact_phone: SPOKEN })));
    await call('create_order', { quote_id: delivery });
    expect((await storedOf(delivery)).contact_phone).toBe(SPOKEN);

    const again = conversation(OWN);
    const pickup = quoteIdOf(
      await again('quote_order', { ...deliveryArgs(), order_type: 'pickup' }),
    );
    await again('create_order', { quote_id: pickup });
    expect((await storedOf(pickup)).contact_phone).toBeNull();
  });

  // Gemerkt wird nur unter einer Nummer, die der Anruf mitbringt: Eine genannte ist ungeprüft und kann jedem gehören.
  it('remembers nobody under a named number, also when the restaurant’s own one was transmitted', async () => {
    const yes = { remember_customer: 'ja', consent_text_version: 2 };
    const remembered = () =>
      runAsTenant(migrator, tenantId, async () => {
        const res = await migrator.query<{ count: string }>(
          'select count(*)::text as count from customers',
        );
        return res.rows[0]?.count;
      });
    for (const transmitted of [OWN, null]) {
      const call = conversation(transmitted);
      const quoteId = quoteIdOf(await call('quote_order', deliveryArgs({ contact_phone: SPOKEN })));
      expect(await call('create_order', { quote_id: quoteId, ...yes })).toMatchObject({
        result: { outcome: 'ordered' },
      });
      expect(await remembered(), String(transmitted)).toBe('0');
    }

    // Gegenprobe: Unter der uebermittelten Nummer des Gastes zaehlt dasselbe Ja.
    const call = conversation(CALLER);
    const quoteId = quoteIdOf(await call('quote_order', deliveryArgs()));
    await call('create_order', { quote_id: quoteId, ...yes });
    expect(await remembered()).toBe('1');
  });

  it('orders without a number when the guest names none, and the intake sees it', async () => {
    const call = conversation(null);
    await call('quote_order', deliveryArgs());
    const quoteId = quoteIdOf(await call('quote_order', deliveryArgs()));
    await call('create_order', { quote_id: quoteId });

    const stored = await storedOf(quoteId);
    expect(stored.contact_phone).toBeNull();
    const { orders } = await withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', NOW));
    expect(orders.find((order) => order.id === stored.order_id)).toMatchObject({
      channel: 'voice',
      without_phone: true,
    });
  });
});

describe('a dish that ran out between the summary and the yes', () => {
  it('is named by the next quote of the same call, and the rest can still be ordered', async () => {
    const soon = await seedOrderableItem(migrator, tenantId, categoryId, {
      name: 'Pizza Bald Aus (erfunden)',
      priceCents: 1090,
    });
    const both = deliveryArgs({
      items: [
        { item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 1 },
        { item_id: soon.itemId, variant_id: soon.variantId, quantity: 1 },
      ],
    });
    const call = conversation(CALLER);
    const quoteId = quoteIdOf(await call('quote_order', both));
    await withTenant(tenantId, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: soon.itemId, available: false, role: 'annahme', actor: STAFF },
        { now: () => NOW },
      ),
    );
    expect(await call('create_order', { quote_id: quoteId })).toMatchObject({
      result: { outcome: 'order_rejected', reason: 'item_unavailable' },
    });

    const again = await call('quote_order', both);
    expect(again).toMatchObject({
      result: { outcome: 'item_rejected', next_step: 'offer_alternative' },
      say: 'Pizza Bald Aus (erfunden) ist gerade leider nicht verfügbar. Was möchten Sie stattdessen?',
    });

    const rest = quoteIdOf(await call('quote_order', deliveryArgs()));
    expect(await call('create_order', { quote_id: rest })).toMatchObject({
      result: { outcome: 'ordered' },
    });
  });
});
