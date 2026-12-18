import {
  closeQuietly,
  connectMigrator,
  recordTenantSignals,
  type DbClient,
} from '@fluvo/db/testing';
import { LiveStateSchema, type LiveState } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { printNextJob } from './helpers/reprint-fixture.js';
import {
  deps,
  seedReprintRestaurant,
  type ReprintRestaurant,
} from './helpers/reprint-route-fixture.js';
import {
  afterOrder,
  acknowledge,
  DUE_MS,
  placeAiOrder,
  printRegistry,
  timerAndDispatch,
} from './helpers/unacknowledged-print-fixture.js';

// Live-Meldung und Notdruck zusammen (ADR 0076, FA-06 2a): Das Klingeln endet, sobald der Notdruck ausgeloest ist.
// „Unquittiert gedruckt“ steht aber erst in der Liste, wenn der Drucker jedes Exemplar bestaetigt hat. Dafuer gibt es kein
// Ereignis im Protokoll; ohne eigenes Zeichen luede die Uebersicht nicht neu. Echte Kern-Befehle, erfundene Daten.

const DUE = afterOrder(DUE_MS);

describe('live updates of an order printed without acknowledgement', () => {
  let migrator: DbClient;
  let app: FastifyInstance;
  let shop: ReprintRestaurant;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(async () => {
    app = buildApp({ deps });
    shop = await seedReprintRestaurant(migrator);
  });

  afterEach(async () => {
    await app.close();
  });

  async function stateOf(of: ReprintRestaurant = shop): Promise<LiveState> {
    const answer = await app.inject({
      method: 'GET',
      url: '/api/live/state',
      headers: { cookie: of.session.cookie },
    });
    expect(answer.statusCode).toBe(200);
    return LiveStateSchema.parse(answer.json());
  }

  async function printTriggered(of: ReprintRestaurant = shop): Promise<string> {
    const orderId = await placeAiOrder(of.restaurant, 'delivery');
    await timerAndDispatch(printRegistry([of.tenantId]), [of.tenantId], DUE);
    return orderId;
  }

  async function confirmNextCopy(of: ReprintRestaurant = shop): Promise<void> {
    if (of.printer === null) throw new Error('Testaufbau: kein Drucker');
    await printNextJob(of.tenantId, of.printer, DUE);
  }

  it('stops ringing with the print and gives another revision once every copy is on paper', async () => {
    const orderId = await placeAiOrder(shop.restaurant, 'delivery');
    expect((await stateOf()).ringing_count).toBe(1);

    await timerAndDispatch(printRegistry([shop.tenantId]), [shop.tenantId], DUE);
    const triggered = await stateOf();
    expect(triggered.ringing_count).toBe(0);

    await confirmNextCopy();
    expect((await stateOf()).orders_revision).toBe(triggered.orders_revision);

    await confirmNextCopy();
    const printed = await stateOf();
    expect(printed.orders_revision).not.toBe(triggered.orders_revision);
    expect(await stateOf()).toEqual(printed);

    await acknowledge(shop.restaurant, orderId, DUE);
    expect((await stateOf()).orders_revision).not.toBe(printed.orders_revision);
  });

  it('a confirmed print of B changes nothing for A', async () => {
    const b = await seedReprintRestaurant(migrator);
    await printTriggered();
    await printTriggered(b);
    const before = await stateOf();
    const beforeB = await stateOf(b);

    await confirmNextCopy(b);
    await confirmNextCopy(b);

    expect(await stateOf()).toEqual(before);
    expect((await stateOf(b)).orders_revision).not.toBe(beforeB.orders_revision);
  });

  it('signals its own restaurant, and only that, when the printer confirms the print', async () => {
    const b = await seedReprintRestaurant(migrator);
    await printTriggered();
    await printTriggered(b);
    const signals = await recordTenantSignals([shop.tenantId, b.tenantId]);
    try {
      await confirmNextCopy();
      expect(await signals.counts()).toEqual([1, 0]);
      await confirmNextCopy(b);
      expect(await signals.counts()).toEqual([1, 1]);
    } finally {
      await signals.stop();
    }
  });

  it('a print after acknowledging sends no signal of its own', async () => {
    const orderId = await placeAiOrder(shop.restaurant, 'takeaway');
    await acknowledge(shop.restaurant, orderId, DUE);
    await timerAndDispatch(printRegistry([shop.tenantId]), [shop.tenantId], DUE);
    const signals = await recordTenantSignals([shop.tenantId]);
    try {
      await confirmNextCopy();
      expect(await signals.counts()).toEqual([0]);
    } finally {
      await signals.stop();
    }
  });
});
