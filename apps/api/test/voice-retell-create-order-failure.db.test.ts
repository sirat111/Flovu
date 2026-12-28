import { sql, withTenant } from '@fluvo/db';
import { tenantCheckPort, type OrderCheckPort } from '@fluvo/module-voice';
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
import type { VoiceOptions } from '../src/routes/voice-retell.js';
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

// `create_order` mit unklarem Ausgang (ADR 0070 Punkt 4): Wirft das Anlegen unerwartet — ein Abbruch beim COMMIT, ein
// `statement_timeout`, ein Fehler nach dem Commit —, kann die Bestellung angelegt sein oder nicht. Eine Uebergabe hiesse
// dann womoeglich „nicht angelegt“. Der Server antwortet deshalb 503, Retell wiederholt, und die Wiederholung unter der
// Sperre der Anruf-Zeile findet die Bestellung oder legt sie an. Dasselbe gilt, wenn das Nachschlagen des Agenten
// scheitert, der Agent unbekannt ist oder die Drossel greift. Der Fehler geht mit seinem Fehlerobjekt an den Meldeweg —
// Klasse und SQLSTATE, nie seine Meldung —, ungedrosselt. Die Pruef-Funktionen und `quote_order` uebergeben in diesen
// Faellen weiter mit 200. `create_order` auf einem beendeten Anruf ohne Bestellung geht jedes Mal an den Meldeweg: Eine
// Bestellung ging womoeglich verloren. Selbst signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');
const NAME = 'Testkund';
const CALLER = '+493023125461';
const CHECK_FAILED = 'server.voice_check_failed';

let migrator: DbClient;
let tenantId: string;
let agentId: string;
let item: OrderableItem;

function buildVoiceApp(
  overrides: Partial<BuildAppOptions> = {},
  voice: Partial<VoiceOptions> = {},
): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS, ...voice },
    ...overrides,
  });
}

function reportingApp(voice: Partial<VoiceOptions> = {}): {
  readonly app: FastifyInstance;
  readonly reports: ErrorReport[];
  readonly lines: string[];
} {
  const reports: ErrorReport[] = [];
  const lines: string[] = [];
  const app = buildVoiceApp(
    {
      log: collectingLog(lines),
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
    },
    voice,
  );
  return { app, reports, lines };
}

async function fn(
  app: FastifyInstance,
  name: string,
  callId: string,
  args: unknown,
  agent: string = agentId,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(callId, agent, {
      from_number: CALLER,
      retell_llm_dynamic_variables: undefined,
    }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
}

async function quoted(app: FastifyInstance, callId: string): Promise<string> {
  const res = await fn(app, 'quote_order', callId, {
    order_type: 'pickup',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
    contact_name: NAME,
  });
  expect(res.statusCode).toBe(200);
  const id: unknown = Reflect.get(Object(Reflect.get(Object(res.json()), 'result')), 'quote_id');
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

function order(
  app: FastifyInstance,
  callId: string,
  quoteId: string,
): Promise<LightMyRequestResponse> {
  return fn(app, 'create_order', callId, { quote_id: quoteId });
}

async function ended(app: FastifyInstance, callId: string): Promise<void> {
  const raw = JSON.stringify({
    event: 'call_ended',
    call: retellCall(callId, agentId, {
      end_timestamp: START_MS + 120_000,
      duration_ms: 120_000,
      disconnection_reason: 'user_hangup',
    }),
  });
  expect((await postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS })).statusCode).toBe(204);
}

function expectUnavailable(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(503);
  expect(res.json()).toEqual({ error: 'unavailable' });
}

function expectOrdered(res: LightMyRequestResponse): void {
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
}

async function ordersWithKey(quoteId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from orders where idempotency_key = $1`,
      [`quote:${quoteId}`],
    );
    return res.rows[0]?.n ?? -1;
  });
}

const QUOTE_NEVER_GIVEN = '77777777-7777-4777-8777-777777777777';

function checkLinesOf(
  lines: readonly string[],
  tool: string,
): ReadonlyArray<Record<string, unknown>> {
  return logEntries(lines).filter(
    (entry) => entry['event'] === 'voice.check' && entry['tool'] === tool,
  );
}

function never(): never {
  throw new Error('select 1/0 ended without an error');
}

// Der echte Port des Restaurants, dessen Anlegen `around` umschliesst.
function portWith(around: OrderCheckPort['createOrder']): (tenant: string) => OrderCheckPort {
  return (tenant) => ({ ...tenantCheckPort(tenant), createOrder: around });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Ausgang (erfunden)' })).id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  item = await seedOrderableItem(
    migrator,
    tenantId,
    (await seedMenuTree(migrator, tenantId)).categoryId,
    { name: 'Pizza Ausgang (erfunden)', priceCents: 990 },
  );
  agentId = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — create_order with an unclear outcome answers 503', () => {
  it('a failure before anything is written: 503, reported with class and SQLSTATE, the retry creates the order', async () => {
    const { app: setup } = reportingApp();
    const { app, reports, lines } = reportingApp({
      checkPortFor: portWith(async () => {
        throw Object.assign(new TypeError(`statement timeout bei ${CALLER}`), { code: '57014' });
      }),
    });
    try {
      const callId = fakeProviderId('call_failed_before');
      const quoteId = await quoted(setup, callId);

      expectUnavailable(await order(app, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(0);
      expectOrdered(await order(setup, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(1);
    } finally {
      await setup.close();
      await app.close();
    }
    const failed = reports.filter((report) => report.kind === CHECK_FAILED);
    expect(failed).toEqual([
      expect.objectContaining({
        error_type: 'TypeError',
        error_code: '57014',
        tenant_id: tenantId,
        route: RETELL_FUNCTIONS_URL,
      }),
    ]);
    expect(JSON.stringify(reports)).not.toContain('statement timeout');
    expect(lines.join('\n')).not.toContain('statement timeout');
    expect(searchableFor(lines.join('\n'), '23125')).not.toContain('23125');
  });

  // Ein echter Fehler der Datenbank kommt von drizzle verpackt an, der SQLSTATE steht in `cause`.
  it('a real database error is reported with its SQLSTATE', async () => {
    const { app: setup } = reportingApp();
    const { app, reports, lines } = reportingApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        createOrder: () => withTenant(tenant, (tx) => tx.execute(sql`select 1/0`).then(never)),
      }),
      // Eine stehende Uhr: Die Zeile ist nie die eines langsamen Aufrufs.
      elapsedMs: () => 0,
    });
    try {
      const callId = fakeProviderId('call_failed_database');
      const quoteId = await quoted(setup, callId);
      expectUnavailable(await order(app, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(0);
    } finally {
      await setup.close();
      await app.close();
    }
    const failed = reports.filter((report) => report.kind === CHECK_FAILED);
    expect(failed).toEqual([expect.objectContaining({ error_code: '22012', tenant_id: tenantId })]);
    expect(failed[0]?.error_type).not.toContain('division');
    // Die Zeile der Pruefung sagt, was geschah: kein Satz an den Anrufer, sondern 503 und eine Wiederholung.
    expect(checkLinesOf(lines, 'create_order')).toEqual([
      expect.objectContaining({
        outcome: 'order_unavailable',
        msg: 'voice: create_order failed, answered 503 for a retry',
      }),
    ]);
  });

  // Eine Ablehnung des Kerns ist kein Fehlschlag der Pruefung: Die KI uebergibt mit eigenem Satz.
  it('a rejection of the core is logged as such, not as a failed check', async () => {
    const { app, lines } = reportingApp({
      checkPortFor: portWith(async () => ({
        outcome: 'order_rejected',
        next_step: 'hand_to_human',
        reason: 'item_unavailable',
      })),
      elapsedMs: () => 0,
    });
    try {
      const res = await order(app, fakeProviderId('call_rejected_line'), QUOTE_NEVER_GIVEN);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, result: { outcome: 'order_rejected' } });
    } finally {
      await app.close();
    }
    expect(checkLinesOf(lines, 'create_order')).toEqual([
      expect.objectContaining({
        outcome: 'order_rejected',
        error_class: 'item_unavailable',
        msg: 'voice: order rejected by the core, handed to a human',
      }),
    ]);
  });

  it('a failure after the commit: 503, and the retry delivers the same one order', async () => {
    const { app: setup } = reportingApp();
    const { app } = reportingApp({
      checkPortFor: (tenant) => {
        const real = tenantCheckPort(tenant);
        return {
          ...real,
          createOrder: async (...args) => {
            await real.createOrder(...args);
            throw new Error('connection lost after COMMIT');
          },
        };
      },
    });
    try {
      const callId = fakeProviderId('call_failed_after');
      const quoteId = await quoted(setup, callId);

      expectUnavailable(await order(app, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(1);

      expectOrdered(await order(setup, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(1);
    } finally {
      await setup.close();
      await app.close();
    }
  });

  it('a lookup of the agent that fails: 503 for create_order, a hand-over for a check', async () => {
    const { app, reports } = reportingApp({
      resolveAgent: async () => {
        throw new TypeError(`Verbindung weg bei ${CALLER}`);
      },
    });
    try {
      const callId = fakeProviderId('call_failed_lookup');
      expectUnavailable(await order(app, callId, '77777777-7777-4777-8777-777777777777'));
      const check = await fn(app, 'get_opening_state', callId, {});
      expect(check.statusCode).toBe(200);
      expect(check.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    } finally {
      await app.close();
    }
    expect(reports.filter((report) => report.kind === 'server.unexpected')).toHaveLength(2);
    expect(JSON.stringify(reports)).not.toContain('Verbindung weg');
  });

  it('an unknown agent: 503 for create_order, a hand-over for a check', async () => {
    const { app } = reportingApp();
    try {
      const callId = fakeProviderId('call_unknown_agent');
      const unknown = fakeProviderId('agent_unbekannt');
      expectUnavailable(
        await fn(
          app,
          'create_order',
          callId,
          { quote_id: '77777777-7777-4777-8777-777777777777' },
          unknown,
        ),
      );
      const check = await fn(app, 'get_opening_state', callId, {}, unknown);
      expect(check.statusCode).toBe(200);
      expect(check.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    } finally {
      await app.close();
    }
  });

  it('the throttle of the call: 503 for create_order, a hand-over for a check', async () => {
    const app = buildVoiceApp({
      voiceTenantThrottle: {
        limit: 1,
        tenantLimit: 100,
        windowMs: 60_000,
        maxKeys: 100,
        globalLimit: 1_000,
      },
    });
    try {
      const callId = fakeProviderId('call_throttled');
      const quoteId = await quoted(app, callId);
      expectUnavailable(await order(app, callId, quoteId));
      expect(await ordersWithKey(quoteId)).toBe(0);
      const check = await fn(app, 'get_opening_state', callId, {});
      expect(check.statusCode).toBe(200);
      expect(check.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
    } finally {
      await app.close();
    }
  });

  it('a check whose port fails keeps its hand-over with 200', async () => {
    const { app } = reportingApp({
      checkPortFor: (tenant) => ({
        ...tenantCheckPort(tenant),
        checkOpeningState: async () => {
          throw new TypeError('kaputt');
        },
      }),
    });
    try {
      const res = await fn(app, 'get_opening_state', fakeProviderId('call_check_failed'), {});
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        ok: false,
        error: 'check_failed',
        next_step: 'hand_to_human',
      });
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/voice/retell/functions — create_order on an ended call without an order is reported each time', () => {
  it('two such calls in one window give two reports; quote_order on ended calls stays throttled', async () => {
    const { app, reports, lines } = reportingApp();
    try {
      for (const label of ['call_ended_order_one', 'call_ended_order_two']) {
        const callId = fakeProviderId(label);
        const quoteId = await quoted(app, callId);
        await ended(app, callId);
        const res = await order(app, callId, quoteId);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
        const again = await fn(app, 'quote_order', callId, {
          order_type: 'pickup',
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
          contact_name: NAME,
        });
        expect(again.json()).toMatchObject({ ok: false, next_step: 'hand_to_human' });
      }
    } finally {
      await app.close();
    }
    const failed = reports.filter(
      (report) => report.kind === CHECK_FAILED && report.error_type === 'call_ended',
    );
    // Zwei aus `create_order`, eines aus `quote_order` (das zweite ist im Fenster unterdrueckt).
    expect(failed).toHaveLength(3);
    const orderLines = logEntries(lines).filter(
      (entry) => entry['tool'] === 'create_order' && entry['error_class'] === 'call_ended',
    );
    expect(orderLines).toHaveLength(2);
  });
});
