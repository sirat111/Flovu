import { randomUUID } from 'node:crypto';
import { setTenantTransferPhone } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedIntakeTablet,
  seedOpeningHours,
  seedTenant,
  seedVoiceAgent,
  setLastSeenAt,
  voiceCallDecisionOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  RETELL_TEMPLATE_VERSION,
  restoreVoiceAgent,
  setAiIntake,
  syncVoiceAgent,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin } from '@fluvo/module-voice/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { parseServerEnv } from '../src/server-env.js';
import { voiceInputsOf } from '../src/voice-env.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  FAKE_PHONE,
  FAKE_PHONE_OTHER,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  postRetell,
} from './helpers/retell.js';

// Der Eingang vor dem Abheben, verdrahtet wie beim Start (`voiceInputsOf`): KI-Schalter, Oeffnungszeiten, zweite
// Nummer und das Lebenszeichen des Annahme-Tablets kommen aus der Datenbank, gesetzt ueber die echten Befehle, nichts davon ist gestellt. Gestellt ist nur die Uhr
// und die Naht der Antwortfrist, damit der Ausgang nicht von der Laufzeit abhaengt. Was die Entscheidung im Einzelnen
// tut, prueft voice-retell-call-inbound.db.test.ts. Erfundene Daten, Nummern aus `+49 30 23125 xxx`.

const URL = '/api/voice/retell/call-inbound';
// Dienstag, 11:00 in Berlin; geoeffnet 10:00–22:00 an jedem Tag.
const OPEN = new Date('2026-12-01T10:00:00.000Z');
// Dienstag, 23:30 in Berlin.
const CLOSED = new Date('2026-12-01T22:30:00.000Z');
const EMPTY = { call_inbound: {} };
const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f6' } as const;
const NUMBER_A = '+493023125081';
const NUMBER_B = '+493023125091';

let migrator: DbClient;
let label = 0;

interface Shop {
  readonly tenantId: string;
  readonly orderAgent: string;
  readonly fallbackAgent: string;
  readonly tablet: string;
}

// Mit `withOrderAgent: false` legt der Test den Bestell-Agenten selbst an.
async function newShop(opts: { readonly withOrderAgent?: boolean } = {}): Promise<Shop> {
  label += 1;
  const tenantId = (
    await seedTenant(migrator, { name: `Test-Pizzeria Verdrahtung ${label} (erfunden)` })
  ).id;
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  return {
    tenantId,
    tablet: await seedIntakeTablet(migrator, tenantId),
    orderAgent:
      opts.withOrderAgent === false
        ? ''
        : (
            await seedVoiceAgent(migrator, tenantId, {
              publishedVersion: 3,
              publishedTemplateVersion: RETELL_TEMPLATE_VERSION,
            })
          ).providerAgentId,
    fallbackAgent: (
      await seedVoiceAgent(migrator, tenantId, { role: 'fallback', publishedVersion: 1 })
    ).providerAgentId,
  };
}

async function switchAi(shop: Shop, enabled: boolean): Promise<void> {
  const result = await withTenant(shop.tenantId, (tx) => setAiIntake(tx, { ...OWNER, enabled }));
  if (!result.ok) throw new Error(`Testaufbau: KI-Schalter scheiterte (${result.error})`);
}

async function setNumber(shop: Shop, transferPhone: string): Promise<void> {
  const result = await withTenant(shop.tenantId, (tx) =>
    setTenantTransferPhone(tx, { ...OWNER, transfer_phone: transferPhone }),
  );
  if (!result.ok) throw new Error(`Testaufbau: zweite Nummer scheiterte (${result.error})`);
}

const wiredInputs = () =>
  voiceInputsOf(
    { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    parseServerEnv({}),
  );

// Loest nur beim Abbruch der Frist auf: So gewinnt die Frist nie.
function holdUntilAborted(_ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

function wiredApp(clock: MovableClock, overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: clock.deps,
    voice: { ...wiredInputs(), sleep: holdUntilAborted },
    ...overrides,
  });
}

function ask(
  app: FastifyInstance,
  clock: MovableClock,
  callId: string,
  agentId: string,
): Promise<LightMyRequestResponse> {
  return postRetell(app, URL, {
    raw: JSON.stringify({
      event: 'call_inbound',
      call_inbound: {
        call_id: callId,
        agent_id: agentId,
        agent_version: 1,
        from_number: FAKE_PHONE,
        to_number: FAKE_PHONE_OTHER,
      },
    }),
    ts: clock.deps.now().getTime(),
  });
}

// Ein Anruf an der Nummer des Restaurants: die Antwort und was dazu festgehalten ist.
async function callTo(app: FastifyInstance, clock: MovableClock, shop: Shop) {
  const callId = fakeProviderId('call_wired');
  const res = await ask(app, clock, callId, shop.fallbackAgent);
  expect(res.statusCode).toBe(200);
  const body = res.rawPayload.toString('utf8');
  expect(body).not.toContain(FAKE_PHONE);
  const answer: unknown = JSON.parse(body);
  return { answer, decision: await voiceCallDecisionOf(migrator, shop.tenantId, callId) };
}

async function atTime<T>(
  now: Date,
  run: (app: FastifyInstance, clock: MovableClock) => Promise<T>,
  overrides: Partial<BuildAppOptions> = {},
): Promise<T> {
  const clock = movableClock(now);
  const app = wiredApp(clock, overrides);
  try {
    return await run(app, clock);
  } finally {
    await app.close();
  }
}

const byOrderAgent = (shop: Shop, transferNumber: string, version = 3) => ({
  answer: {
    call_inbound: {
      override_agent_id: shop.orderAgent,
      override_agent_version: version,
      dynamic_variables: { quote_id: '', transfer_number: transferNumber },
    },
  },
  decision: 'accept_order',
});

const byFallbackAgent = (shop: Shop) => ({
  answer: { call_inbound: { override_agent_id: shop.fallbackAgent, override_agent_version: 1 } },
  decision: 'accept_fallback',
});

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('the inbound call before pickup, wired as at the start of the server', () => {
  it('switched on and open: the order agent takes the call', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    await switchAi(shop, true);
    expect(await atTime(OPEN, (app, clock) => callTo(app, clock, shop))).toEqual(
      byOrderAgent(shop, NUMBER_A),
    );
  });

  it('switched off again: the fallback agent takes the next call, without a restart', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    await switchAi(shop, true);
    await atTime(OPEN, async (app, clock) => {
      expect(await callTo(app, clock, shop)).toEqual(byOrderAgent(shop, NUMBER_A));
      await switchAi(shop, false);
      expect(await callTo(app, clock, shop)).toEqual(byFallbackAgent(shop));
    });
  });

  it('a restaurant that never set the switch: the fallback agent takes the call', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    expect(await atTime(OPEN, (app, clock) => callTo(app, clock, shop))).toEqual(
      byFallbackAgent(shop),
    );
  });

  it('switched on but closed: the fallback agent takes the call', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    await switchAi(shop, true);
    expect(await atTime(CLOSED, (app, clock) => callTo(app, clock, shop))).toEqual(
      byFallbackAgent(shop),
    );
  });

  it('the tablet silent for two minutes: the fallback agent takes the call until it is back', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    await switchAi(shop, true);
    const seen = (secondsAgo: number) =>
      setLastSeenAt(
        migrator,
        shop.tenantId,
        shop.tablet,
        new Date(OPEN.getTime() - secondsAgo * 1000),
      );
    await atTime(OPEN, async (app, clock) => {
      await seen(119);
      expect(await callTo(app, clock, shop)).toEqual(byOrderAgent(shop, NUMBER_A));
      await seen(120);
      expect(await callTo(app, clock, shop)).toEqual(byFallbackAgent(shop));
      await seen(0);
      expect(await callTo(app, clock, shop)).toEqual(byOrderAgent(shop, NUMBER_A));
    });
  });

  it('the silent tablet of A never pauses B', async () => {
    const a = await newShop();
    const b = await newShop();
    for (const shop of [a, b]) {
      await setNumber(shop, NUMBER_A);
      await switchAi(shop, true);
    }
    await setLastSeenAt(migrator, a.tenantId, a.tablet, null);
    await atTime(OPEN, async (app, clock) => {
      expect(await callTo(app, clock, a)).toEqual(byFallbackAgent(a));
      expect(await callTo(app, clock, b)).toEqual(byOrderAgent(b, NUMBER_A));
    });
  });

  it.each([true, false])('without a second number the answer is empty (switch %s)', async (on) => {
    const shop = await newShop();
    await switchAi(shop, on);
    expect(await atTime(OPEN, (app, clock) => callTo(app, clock, shop))).toEqual({
      answer: EMPTY,
      decision: 'empty',
    });
  });

  it('switch and number of B never act on A, and the other way round', async () => {
    const a = await newShop();
    const b = await newShop();
    await setNumber(a, NUMBER_A);
    await switchAi(a, true);
    await atTime(OPEN, async (app, clock) => {
      // B hat noch nichts gesetzt.
      expect(await callTo(app, clock, a)).toEqual(byOrderAgent(a, NUMBER_A));
      expect(await callTo(app, clock, b)).toEqual({ answer: EMPTY, decision: 'empty' });

      await setNumber(b, NUMBER_B);
      expect(await callTo(app, clock, a)).toEqual(byOrderAgent(a, NUMBER_A));
      expect(await callTo(app, clock, b)).toEqual(byFallbackAgent(b));

      await switchAi(b, true);
      await switchAi(a, false);
      expect(await callTo(app, clock, a)).toEqual(byFallbackAgent(a));
      expect(await callTo(app, clock, b)).toEqual(byOrderAgent(b, NUMBER_B));
    });
  });

  it('after the previous version is restored, the very next call hears it; B keeps its own', async () => {
    const a = await newShop({ withOrderAgent: false });
    const b = await newShop();
    for (const shop of [a, b]) {
      await setNumber(shop, NUMBER_A);
      await switchAi(shop, true);
    }
    const deps: VoiceAgentSyncDeps = {
      admin: createFakeAgentAdmin(),
      serverBaseUrl: 'https://fluvo-test.invalid',
      autoPublish: 'off',
      now: () => OPEN,
      newLeaseToken: () => randomUUID(),
    };
    const created = await createVoiceAgent(deps, a.tenantId);
    if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
    const managed = { ...a, orderAgent: created.provider_agent_id };
    await atTime(OPEN, async (app, clock) => {
      // Noch nie veroeffentlicht: Der Notfall-Agent nimmt an.
      expect(await callTo(app, clock, managed)).toEqual(byFallbackAgent(managed));
      expect(await publishVoiceAgent(deps, a.tenantId)).toMatchObject({ published_version: 0 });
      expect(await callTo(app, clock, managed)).toEqual(byOrderAgent(managed, NUMBER_A, 0));

      await runAsTenant(migrator, a.tenantId, () =>
        migrator.query('update tenants set name = $1 where id = $2', [
          `Test-Pizzeria Umbenannt ${label} (erfunden)`,
          a.tenantId,
        ]),
      );
      expect(await syncVoiceAgent(deps, a.tenantId, { trigger: 'command' })).toMatchObject({
        ok: true,
      });
      expect(await publishVoiceAgent(deps, a.tenantId)).toMatchObject({ published_version: 1 });
      expect(await callTo(app, clock, managed)).toEqual(byOrderAgent(managed, NUMBER_A, 1));

      expect(await restoreVoiceAgent(deps, a.tenantId)).toMatchObject({ restored_version: 0 });
      expect(await callTo(app, clock, managed)).toEqual(byOrderAgent(managed, NUMBER_A, 0));
      expect(await callTo(app, clock, b)).toEqual(byOrderAgent(b, NUMBER_A));
    });
  });

  it('logs the decision with the restaurant, never a number', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    await switchAi(shop, true);
    const lines: string[] = [];
    await atTime(OPEN, (app, clock) => callTo(app, clock, shop), { log: collectingLog(lines) });

    expect(logEntries(lines)).toContainEqual(
      expect.objectContaining({
        event: 'voice.call_inbound',
        tenant_id: shop.tenantId,
        decision: 'accept_order',
        agent_version: 3,
      }),
    );
    expect(lines.join('\n')).not.toContain('23125');
  });

  it('the log tells closed from switched off', async () => {
    const shop = await newShop();
    await setNumber(shop, NUMBER_A);
    const reasonAt = async (now: Date): Promise<unknown> => {
      const lines: string[] = [];
      await atTime(now, (app, clock) => callTo(app, clock, shop), { log: collectingLog(lines) });
      return logEntries(lines).find((e) => e['event'] === 'voice.call_inbound')?.['reason'];
    };
    await switchAi(shop, true);
    expect(await reasonAt(CLOSED)).toBe('closed');
    await switchAi(shop, false);
    expect(await reasonAt(CLOSED)).toBe('ai_inactive');
    expect(await reasonAt(OPEN)).toBe('ai_inactive');
  });

  it('a switch that cannot be read is an error, never read as off or on', async () => {
    const shop = await newShop();
    const { inbound } = wiredInputs();
    expect(inbound).toBeDefined();
    await withTenant(shop.tenantId, async (tx) => {
      // Nach einem Fehler nimmt die Transaktion keine Abfrage mehr an: So scheitert das Lesen wirklich.
      await expect(tx.execute(sql`select 1 / 0`)).rejects.toThrow();
      await expect(
        inbound?.isAiIntakeActive(tx, { tenantId: shop.tenantId, now: OPEN }),
      ).rejects.toThrow();
    });
  });
});
