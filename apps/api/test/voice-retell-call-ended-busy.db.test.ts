// Die allgemeine Sperrfrist bleibt hier auf dem Standard des Pools, BEVOR das erste withTenant ihn (lazy) erzeugt: Eine
// andere Datei, die sie fuer sich verkuerzt, darf diesen Test nicht gruen machen. Das Ende eines Anrufs wartet mit
// eigener, kurzer Frist, unabhaengig von dieser Einstellung.
const GENERAL_LOCK_WAIT_MS = 5_000;
process.env['FLOVU_LOCK_TIMEOUT_MS'] = String(GENERAL_LOCK_WAIT_MS);
// Zwischen der eigenen Frist des Anruf-Endes (2 s) und der allgemeinen.
const LOCK_WAIT_LIMIT_MS = 2_500;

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
  seedVoiceAgent,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { answerBeforeLockWaitOf } from './helpers/call-lock-race.js';
import { movableClock } from './helpers/clock.js';
import {
  RETELL_EVENTS_URL,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  postRetell,
  retellCall,
} from './helpers/retell.js';
import { searchableFor } from './helpers/control-values.js';

// Ende eines Anrufs, waehrend jemand das Gespraech haelt (ADR 0070): Retell wartet auf die Antwort eines Ereignisses
// 10 s. Der Server antwortet deshalb mit eigener, kurzer Sperrfrist 503 `busy`, lange vor dieser Frist und unabhaengig
// von `FLOVU_LOCK_TIMEOUT_MS`, damit Retell das Ende erneut schickt. Ein belegtes Ende geht an den Meldeweg, gedrosselt
// je Fenster wie die anderen Ablehnungen der Eingaenge. Selbst signierte Ereignisse, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const END_MS = START_MS + 120_000;

let migrator: DbClient;
let tenantA: string;
let agentA: string;
let itemA: OrderableItem;
let tenantB: string;
let agentB: string;
let itemB: OrderableItem;

interface Shop {
  readonly tenantId: string;
  readonly agentId: string;
  readonly item: OrderableItem;
}

const shopA = (): Shop => ({ tenantId: tenantA, agentId: agentA, item: itemA });
const shopB = (): Shop => ({ tenantId: tenantB, agentId: agentB, item: itemB });

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

async function quoted(
  app: FastifyInstance,
  callId: string,
  shop: Shop = shopA(),
  ts: number = TS,
): Promise<void> {
  const raw = JSON.stringify({
    name: 'quote_order',
    args: {
      order_type: 'pickup',
      items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }],
      contact_name: 'Testkund',
    },
    call: retellCall(callId, shop.agentId, { retell_llm_dynamic_variables: undefined }),
  });
  const res = await postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts });
  expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'ok' } });
}

async function ended(
  app: FastifyInstance,
  callId: string,
  shop: Shop = shopA(),
  ts: number = TS,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    event: 'call_ended',
    call: retellCall(callId, shop.agentId, {
      end_timestamp: END_MS,
      duration_ms: END_MS - START_MS,
      disconnection_reason: 'user_hangup',
    }),
  });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts });
}

async function callIdOf(callId: string, tenantId: string = tenantA): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(
      `select id::text as id from voice_calls where provider_call_id = $1`,
      [callId],
    );
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('Anruf fehlt');
    return id;
  });
}

// Haelt die Zeile des Anrufs und das Gespraech, wie es ein laufendes Ablegen taete, bis `release` aufgerufen wird.
async function hold(
  callId: string,
  tenantId: string = tenantA,
): Promise<{ holder: DbClient; release: () => Promise<void> }> {
  const row = await callIdOf(callId, tenantId);
  const holder = await connectMigrator();
  await holder.query('begin');
  await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
  await holder.query(`select id from voice_calls where id = $1 for update`, [row]);
  await holder.query(
    `select pg_advisory_xact_lock(hashtextextended(
       'order_quote:' || current_setting('app.tenant_id')::uuid::text || ':' || $1::uuid::text, 0))`,
    [row],
  );
  return {
    holder,
    release: async () => {
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
    },
  };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Ende belegt (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantA);
  await seedIntakeTablet(migrator, tenantA);
  itemA = await seedOrderableItem(
    migrator,
    tenantA,
    (await seedMenuTree(migrator, tenantA)).categoryId,
    { name: 'Pizza Ende belegt (erfunden)', priceCents: 990 },
  );
  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Ende belegt B (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantB);
  await seedIntakeTablet(migrator, tenantB);
  itemB = await seedOrderableItem(
    migrator,
    tenantB,
    (await seedMenuTree(migrator, tenantB)).categoryId,
    { name: 'Pizza Ende belegt B (erfunden)', priceCents: 990 },
  );
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/events — call_ended on a held conversation answers in time', () => {
  it('answers 503 busy with its own short lock wait, before the general one runs out', async () => {
    const app = buildVoiceApp();
    const call = fakeProviderId('call_busy_fast');
    await quoted(app, call);
    const held = await hold(call);
    try {
      const res = await answerBeforeLockWaitOf(
        LOCK_WAIT_LIMIT_MS,
        { migrator, holder: held.holder, tenantId: tenantA, providerCallId: call },
        () => ended(app, call),
      );

      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'busy' });
    } finally {
      await held.release();
      await app.close();
    }
  }, 30_000);
});

describe('POST /api/voice/retell/events — a busy call end reaches the report path', () => {
  it('reports voice.call_busy once per window, with ids only', async () => {
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const calls = [fakeProviderId('call_busy_report'), fakeProviderId('call_busy_report')];
    try {
      for (const call of calls) {
        await quoted(app, call);
        const held = await hold(call);
        try {
          expect((await ended(app, call)).statusCode).toBe(503);
        } finally {
          await held.release();
        }
      }
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.route === RETELL_EVENTS_URL)).toEqual([
      expect.objectContaining({ kind: 'server.voice_call_busy', error_type: 'busy' }),
    ]);
    expect(searchableFor(JSON.stringify(reports), '23125')).not.toContain('23125');
    expect(JSON.stringify(reports)).not.toContain('Testkund');
  }, 40_000);
});

describe('POST /api/voice/retell/events — a busy call end is throttled per restaurant', () => {
  const WINDOW_MS = 60_000;

  it('a busy end at B is reported in the window of A; a second one at A is counted in the next line', async () => {
    const clock = movableClock(T0);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const app = buildVoiceApp({
      deps: clock.deps,
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    });
    const steps: ReadonlyArray<{ readonly shop: Shop; readonly later?: true }> = [
      { shop: shopA() },
      { shop: shopB() },
      { shop: shopA() },
      { shop: shopA(), later: true },
    ];
    try {
      for (const step of steps) {
        if (step.later) clock.advance(WINDOW_MS);
        const ts = step.later ? TS + WINDOW_MS : TS;
        const call = fakeProviderId('call_busy_tenant');
        await quoted(app, call, step.shop, ts);
        const held = await hold(call, step.shop.tenantId);
        try {
          expect((await ended(app, call, step.shop, ts)).statusCode).toBe(503);
        } finally {
          await held.release();
        }
      }
    } finally {
      await app.close();
    }
    const busy = reports.filter((report) => report.kind === 'server.voice_call_busy');
    expect(busy.map((report) => report.tenant_id)).toEqual([tenantA, tenantB, tenantA]);

    const counted = (tenantId: string): readonly unknown[] =>
      logEntries(lines)
        .filter(
          (entry) =>
            entry['event'] === 'voice.call_busy' &&
            entry['tenant_id'] === tenantId &&
            'suppressed' in entry,
        )
        .map((entry) => entry['suppressed']);
    expect(counted(tenantA).at(-1)).toBe(1);
    expect(counted(tenantB).filter((suppressed) => suppressed !== 0)).toEqual([]);
  }, 60_000);
});
