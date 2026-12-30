import { tenantCheckPort, type OrderCheckPort } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedVoiceAgent,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import { phoneForms, withoutClock } from './helpers/log-capture.js';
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

// Die bestaetigte Adresse ueber die Route der Funktionsaufrufe (ADR 0053, Nachtrag 2026-12-30): `validate_address` und
// `quote_order` kommen als zwei Anfragen desselben Anrufs und teilen sich den Stand des Gespraechs im Speicher des
// Servers. Ein unbekannter Ortsteil wird einmal nachgefragt, dann uebergibt die KI; die Logzeile nennt den Grund, nie
// Strasse, Ort oder Rufnummer. Das Gespraechsende (`call_ended`) loescht den Stand. Selbst signierte Aufrufe, erfundene
// Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const START_MS = Date.parse('2026-12-01T09:58:00.000Z');

const CALLER = '+493023125403';
const CALLER_SPOKEN = '+49 30 23125 403';
const STREET = 'Musterstraße (erfunden)';
const HOUSE = '7';
const POSTAL = '99908';
const NORTH = 'Musterdorf/Nord (erfunden)';
const SOUTH = 'Musterdorf/Süd (erfunden)';
const SPOKEN_DISTRICT = 'Musterdorf Nord';
const UNKNOWN_DISTRICT = 'Gibtsnichtviertel (erfunden)';

let migrator: DbClient;
let tenantId: string;
let agentId: string;
let item: OrderableItem;
let northZone: string;

function buildVoiceApp(overrides: Partial<BuildAppOptions> = {}): FastifyInstance {
  return buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
    ...overrides,
  });
}

async function call(
  app: FastifyInstance,
  callId: string,
  name: 'validate_address' | 'quote_order',
  args: Record<string, unknown>,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    name,
    args,
    call: retellCall(callId, agentId, { from_number: CALLER }),
  });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
}

function validate(
  app: FastifyInstance,
  callId: string,
  city_district: string,
): Promise<LightMyRequestResponse> {
  return call(app, callId, 'validate_address', {
    street: STREET,
    house_number: HOUSE,
    postal_code: POSTAL,
    city_district,
  });
}

function quote(
  app: FastifyInstance,
  callId: string,
  city_district: string,
): Promise<LightMyRequestResponse> {
  return call(app, callId, 'quote_order', {
    order_type: 'delivery',
    items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
    contact_name: 'Testkund',
    delivery_address: { street: STREET, house_number: HOUSE, postal_code: POSTAL, city_district },
  });
}

async function event(
  app: FastifyInstance,
  name: 'call_started' | 'call_ended',
  callId: string,
): Promise<LightMyRequestResponse> {
  const extra =
    name === 'call_ended'
      ? {
          end_timestamp: START_MS + 60_000,
          duration_ms: 60_000,
          disconnection_reason: 'user_hangup',
        }
      : {};
  const raw = JSON.stringify({ event: name, call: retellCall(callId, agentId, extra) });
  return postRetell(app, RETELL_EVENTS_URL, { raw, ts: TS });
}

function resultOf(res: LightMyRequestResponse): unknown {
  expect(res.statusCode).toBe(200);
  const body: unknown = res.json();
  return typeof body === 'object' && body !== null ? Reflect.get(body, 'result') : undefined;
}

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Ortsbestätigung HTTP (erfunden)' }))
    .id;
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const tree = await seedMenuTree(migrator, tenantId);
  item = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Pizza Ortsbestätigung (erfunden)',
    priceCents: 1500,
  });
  northZone = await seedDeliveryZone(migrator, tenantId, {
    name: NORTH,
    postalCode: POSTAL,
    deliveryFeeCents: 250,
    minOrderCents: 1000,
  });
  await seedDeliveryZone(migrator, tenantId, {
    name: SOUTH,
    postalCode: POSTAL,
    deliveryFeeCents: 400,
    minOrderCents: 1000,
  });
  agentId = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — the confirmed address across the requests of a call', () => {
  it('a quote after the check of the same call takes the confirmed zone', async () => {
    const app = buildVoiceApp();
    try {
      const callId = fakeProviderId('call_confirmed_http');
      expect(resultOf(await validate(app, callId, NORTH))).toMatchObject({
        outcome: 'in_area',
        zone_id: northZone,
      });
      expect(resultOf(await quote(app, callId, SPOKEN_DISTRICT))).toMatchObject({
        outcome: 'ok',
        delivery_fee_cents: 250,
        total_cents: 1750,
      });

      // Gegenprobe: Ein Anruf ohne bestaetigte Adresse wird nach dem Ortsteil gefragt.
      expect(
        resultOf(await quote(app, fakeProviderId('call_confirmed_http_none'), SPOKEN_DISTRICT)),
      ).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_district' });
    } finally {
      await app.close();
    }
  });

  it('asks once for an unknown district, then hands over; the log names the reason only', async () => {
    const lines: string[] = [];
    const app = buildVoiceApp({ log: collectingLog(lines) });
    const callId = fakeProviderId('call_district_unknown_http');
    try {
      expect(resultOf(await validate(app, callId, UNKNOWN_DISTRICT))).toMatchObject({
        outcome: 'ambiguous',
        next_step: 'ask_district',
        reason: 'district_unknown',
      });
      const second = await quote(app, callId, UNKNOWN_DISTRICT);
      expect(second.json()).toMatchObject({
        next_step: 'hand_to_human',
        result: {
          outcome: 'zone_unavailable',
          next_step: 'hand_to_human',
          reason: 'district_unknown',
        },
      });
    } finally {
      await app.close();
    }
    const checks = logEntries(lines).filter(
      (entry) => entry['event'] === 'voice.check' || entry['event'] === 'voice.check_slow',
    );
    expect(checks.map((entry) => [entry['tool'], entry['outcome'], entry['reason']])).toEqual([
      ['validate_address', 'ambiguous', 'district_unknown'],
      ['quote_order', 'zone_unavailable', 'district_unknown'],
    ]);
    const log = withoutClock(lines.join('\n'));
    for (const secret of [
      STREET,
      UNKNOWN_DISTRICT,
      NORTH,
      SOUTH,
      ...phoneForms(CALLER_SPOKEN),
      CALLER.slice(3),
    ]) {
      expect(log, secret).not.toContain(secret);
    }
  });

  it('forgets the confirmed zone when the call ends', async () => {
    const handedOn: (string | undefined)[] = [];
    const app = buildVoiceApp({
      voice: {
        retellApiKeys: RETELL_KEYS,
        retellSourceIps: RETELL_SOURCE_IPS,
        checkPortFor: (tenant, hooks): OrderCheckPort => {
          const real = tenantCheckPort(tenant, hooks);
          return {
            ...real,
            saveQuote: (args, ctx, seal, confirmedZoneId) => {
              handedOn.push(confirmedZoneId);
              return real.saveQuote(args, ctx, seal, confirmedZoneId);
            },
          };
        },
      },
    });
    try {
      const callId = fakeProviderId('call_confirmed_ended');
      expect((await event(app, 'call_started', callId)).statusCode).toBe(204);
      await validate(app, callId, NORTH);
      expect(resultOf(await quote(app, callId, SPOKEN_DISTRICT))).toMatchObject({ outcome: 'ok' });
      await validate(app, callId, NORTH);

      expect((await event(app, 'call_ended', callId)).statusCode).toBe(204);
      await quote(app, callId, SPOKEN_DISTRICT);

      expect(handedOn).toEqual([northZone, undefined]);
    } finally {
      await app.close();
    }
  });
});
