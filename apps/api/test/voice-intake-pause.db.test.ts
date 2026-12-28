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
  setLastSeenAt,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { tenantCheckPort, type OrderCheckPort } from '@fluvo/module-voice';
import type { ErrorReport } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { recordPauseOf } from '../src/routes/voice-intake-pause.js';
import type { RecordPause } from '../src/routes/voice-retell-common.js';
import type { VoiceInboundOptions } from '../src/routes/voice-retell-inbound.js';
import { voiceInboundPorts } from '../src/voice-inbound-ports.js';
import { movableClock } from './helpers/clock.js';
import { manualDeadline } from './helpers/manual-deadline.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  phoneSpellings,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Trifft ein Anruf auf ein stilles Annahme-Tablet, steht das im Ereignisprotokoll: vor dem Abheben oder beim ersten
// abgelehnten Funktionsaufruf, je Stille einmal. Die Antwort an die KI wartet nie darauf und haengt nie davon ab. Das
// Lebenszeichen, die Entscheidung und das Ereignis sind echt; gestellt sind nur Uhr, Frist und die Naehte zu KI-Schalter
// und zweiter Nummer. Erfundene Daten.

const URL = '/api/voice/retell/call-inbound';
const NOW = new Date('2026-12-01T10:00:00.000Z');
const SILENT = new Date(NOW.getTime() - 120_000);
const FRESH = new Date(NOW.getTime() - 119_000);

let migrator: DbClient;

interface Shop {
  readonly tenantId: string;
  readonly orderAgent: string;
  readonly fallbackAgent: string;
  readonly item: OrderableItem;
  readonly tablet: string;
}

async function newShop(lastSeenAt: Date): Promise<Shop> {
  const tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Pause (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const agent = async (role: 'order' | 'fallback') =>
    (await seedVoiceAgent(migrator, tenantId, { role, publishedVersion: 1 })).providerAgentId;
  return {
    tenantId,
    orderAgent: await agent('order'),
    fallbackAgent: await agent('fallback'),
    item: await seedOrderableItem(migrator, tenantId, categoryId, {
      name: 'Pizza KI-Pause (erfunden)',
      priceCents: 990,
    }),
    tablet: await seedIntakeTablet(migrator, tenantId, lastSeenAt),
  };
}

// Was die Route aufzeichnen liess. Sie wartet nicht darauf; der Test wartet auf genau diese Auftraege.
let recordings: Promise<unknown>[] = [];

interface AppOptions {
  readonly checkPortFor?: (tenantId: string) => OrderCheckPort;
  readonly inbound?: Partial<VoiceInboundOptions>;
  readonly record?: RecordPause;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly lines?: string[];
  readonly reports?: ErrorReport[];
}

function pauseApp(opts: AppOptions = {}): FastifyInstance {
  const record = opts.record ?? recordPauseOf;
  return buildApp({
    deps: movableClock(NOW).deps,
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      inbound: {
        ...voiceInboundPorts,
        isAiIntakeActive: () => Promise.resolve(true),
        readTransferPhone: () => Promise.resolve('+493023125071'),
        ...opts.inbound,
      },
      recordPause: (...args) => {
        const recording = record(...args);
        recordings.push(recording);
        return recording;
      },
      sleep: opts.sleep ?? manualDeadline().sleep,
      ...(opts.checkPortFor === undefined ? {} : { checkPortFor: opts.checkPortFor }),
    },
    ...(opts.lines === undefined ? {} : { log: collectingLog(opts.lines) }),
    ...(opts.reports === undefined
      ? {}
      : { errorReporter: () => ({ report: (entry) => void opts.reports?.push(entry) }) }),
  });
}

async function withApp<T>(opts: AppOptions, run: (app: FastifyInstance) => Promise<T>): Promise<T> {
  const app = pauseApp(opts);
  try {
    return await run(app);
  } finally {
    await Promise.allSettled(recordings);
    await app.close();
  }
}

async function ring(app: FastifyInstance, shop: Shop, callId = fakeProviderId('call_pause')) {
  const res = await postRetell(app, URL, {
    raw: JSON.stringify({
      event: 'call_inbound',
      call_inbound: {
        call_id: callId,
        agent_id: shop.fallbackAgent,
        agent_version: 1,
        from_number: FAKE_PHONE,
        to_number: FAKE_PHONE_OTHER,
      },
    }),
    ts: NOW.getTime(),
  });
  expect(res.statusCode).toBe(200);
  await Promise.allSettled(recordings);
  return res.json<{ readonly call_inbound: Record<string, unknown> }>().call_inbound;
}

async function quote(app: FastifyInstance, shop: Shop) {
  const res = await postRetell(app, RETELL_FUNCTIONS_URL, {
    raw: JSON.stringify({
      name: 'quote_order',
      args: {
        order_type: 'pickup',
        items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }],
        contact_name: 'Testkund',
      },
      call: retellCall(fakeProviderId('call_pause_quote'), shop.orderAgent),
    }),
    ts: NOW.getTime(),
  });
  expect(res.statusCode).toBe(200);
  await Promise.allSettled(recordings);
  return res.json<unknown>();
}

async function pausesOf(tenantId: string): Promise<readonly unknown[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ payload: unknown }>(
      `select payload from order_events
        where tenant_id = $1 and type = 'voice_intake.device_unreachable' order by occurred_at, id`,
      [tenantId],
    );
    return res.rows.map((row) => row.payload);
  });
}

const pause = (trigger: string, lastSeenAt: Date) => ({
  trigger,
  last_seen_at: lastSeenAt.toISOString(),
});

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  recordings = [];
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('a call that meets a silent intake tablet', () => {
  it('is recorded once per silence, however many calls and functions meet it', async () => {
    const shop = await newShop(SILENT);
    await withApp({}, async (app) => {
      expect(await ring(app, shop)).toEqual({
        override_agent_id: shop.fallbackAgent,
        override_agent_version: 1,
      });
      await ring(app, shop);
      expect(await quote(app, shop)).toMatchObject({
        result: { outcome: 'intake_unreachable', next_step: 'hand_to_human' },
      });
    });
    expect(recordings).toHaveLength(3);
    expect(await pausesOf(shop.tenantId)).toEqual([pause('inbound', SILENT)]);
  });

  it('is recorded from the refused function when the tablet fell silent during the call', async () => {
    const shop = await newShop(FRESH);
    await withApp({}, async (app) => {
      expect(await ring(app, shop)).toMatchObject({ override_agent_id: shop.orderAgent });
      expect(recordings).toEqual([]);
      await setLastSeenAt(migrator, shop.tenantId, shop.tablet, SILENT);
      expect(await quote(app, shop)).toMatchObject({ next_step: 'hand_to_human' });
    });
    expect(await pausesOf(shop.tenantId)).toEqual([pause('function_call', SILENT)]);
  });

  it('is recorded also when nobody can put the call through', async () => {
    const shop = await newShop(SILENT);
    const inbound = { readTransferPhone: () => Promise.resolve(null) };
    await withApp({ inbound }, async (app) => {
      expect(await ring(app, shop)).toEqual({});
    });
    expect(await pausesOf(shop.tenantId)).toEqual([pause('inbound', SILENT)]);
  });

  it('is recorded also when the decision came after the deadline', async () => {
    const shop = await newShop(SILENT);
    const deadline = manualDeadline();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let noted: () => void = () => undefined;
    const recorded = new Promise<void>((resolve) => {
      noted = resolve;
    });
    const inbound = {
      isAiIntakeActive: async () => {
        deadline.expire();
        await held;
        return true;
      },
    };
    const record: RecordPause = async (...args) => {
      await recordPauseOf(...args);
      noted();
    };
    await withApp({ inbound, record, sleep: deadline.sleep }, async (app) => {
      expect(await ring(app, shop)).toEqual({});
      release();
      await recorded;
    });
    expect(await pausesOf(shop.tenantId)).toEqual([pause('inbound', SILENT)]);
  });

  it('is recorded also when the function was refused after the deadline', async () => {
    const shop = await newShop(SILENT);
    const deadline = manualDeadline();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let noted: () => void = () => undefined;
    const recorded = new Promise<void>((resolve) => {
      noted = resolve;
    });
    const checkPortFor = (tenantId: string): OrderCheckPort => {
      const port = tenantCheckPort(tenantId);
      return {
        ...port,
        saveQuote: async (...args) => {
          deadline.expire();
          await held;
          return port.saveQuote(...args);
        },
      };
    };
    const record: RecordPause = async (...args) => {
      await recordPauseOf(...args);
      noted();
    };
    await withApp({ checkPortFor, record, sleep: deadline.sleep }, async (app) => {
      expect(await quote(app, shop)).toMatchObject({ next_step: 'hand_to_human' });
      expect(recordings).toEqual([]);
      release();
      await recorded;
    });
    expect(await pausesOf(shop.tenantId)).toEqual([pause('function_call', SILENT)]);
  });

  it('is recorded for its own restaurant only', async () => {
    const shop = await newShop(SILENT);
    const other = await newShop(SILENT);
    await withApp({}, async (app) => {
      await ring(app, shop);
      expect(await pausesOf(other.tenantId)).toEqual([]);
      await quote(app, other);
    });
    expect(await pausesOf(shop.tenantId)).toEqual([pause('inbound', SILENT)]);
    expect(await pausesOf(other.tenantId)).toEqual([pause('function_call', SILENT)]);
  });
});

describe('no pause is recorded', () => {
  it('while the tablet is there, or when the AI would not have taken the call anyway', async () => {
    const there = await newShop(FRESH);
    const silent = await newShop(SILENT);
    await withApp({}, async (app) => {
      await ring(app, there);
      await quote(app, there);
    });
    await withApp({ inbound: { isAiIntakeActive: () => Promise.resolve(false) } }, async (app) => {
      await ring(app, silent);
    });
    expect(recordings).toEqual([]);
    expect(await pausesOf(there.tenantId)).toEqual([]);
    expect(await pausesOf(silent.tenantId)).toEqual([]);
  });

  // Retell fragt zu demselben Anruf noch einmal; der Bestell-Agent bleibt dran, also hat die Stille noch keine Folge.
  it('when the repeated question keeps the order agent', async () => {
    const shop = await newShop(FRESH);
    const callId = fakeProviderId('call_pause_repeat');
    await withApp({}, async (app) => {
      await ring(app, shop, callId);
      await setLastSeenAt(migrator, shop.tenantId, shop.tablet, SILENT);
      expect(await ring(app, shop, callId)).toMatchObject({ override_agent_id: shop.orderAgent });
    });
    expect(recordings).toEqual([]);
  });
});

describe('when the pause cannot be recorded', () => {
  it('answers the same, and reports the failure without personal data', async () => {
    const shop = await newShop(SILENT);
    const lines: string[] = [];
    const reports: ErrorReport[] = [];
    const record: RecordPause = () => Promise.reject(new Error(`kaputt ${FAKE_PHONE}`));
    await withApp({ record, lines, reports }, async (app) => {
      expect(await ring(app, shop)).toMatchObject({ override_agent_id: shop.fallbackAgent });
      expect(await quote(app, shop)).toMatchObject({ next_step: 'hand_to_human' });
    });
    const failed = logEntries(lines).filter((e) => e['event'] === 'voice.intake_pause_failed');
    expect(failed).toEqual([
      expect.objectContaining({ tenant_id: shop.tenantId, trigger: 'inbound' }),
      expect.objectContaining({ tenant_id: shop.tenantId, trigger: 'function_call' }),
    ]);
    expect(reports.map((entry) => entry.kind)).toEqual(['server.unexpected', 'server.unexpected']);
    for (const spelling of phoneSpellings(FAKE_PHONE)) {
      expect(lines.join('\n')).not.toContain(spelling);
      expect(JSON.stringify(reports)).not.toContain(spelling);
    }
  });
});
