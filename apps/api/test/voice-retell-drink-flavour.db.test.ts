import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  seedAlwaysOpen,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedIntakeTablet,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  seedVoiceAgent,
  type DbClient,
} from '@fluvo/db/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Ein Getraenk ueber seine Sorte, ueber die Route der Funktionsaufrufe: „Orange“ findet die Dose mit gesetzter Sorte,
// und mit den Kennungen aus dieser Antwort traegt das Angebot die Wahl. Unter dem Tenant des Agenten; das andere
// Restaurant findet die Sorte nicht. Selbst signierte Aufrufe, erfundene Daten.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const CAN_PRICE = 250;
const ORANGE_SURCHARGE = 20;

let migrator: DbClient;
let agentA: string;
let agentB: string;
let canId: string;
let canVariant: string;
let orange: string;
let app: FastifyInstance;

async function ask(
  name: string,
  args: unknown,
  agentId: string,
  callId: string,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({ name, args, call: retellCall(callId, agentId) });
  return postRetell(app, RETELL_FUNCTIONS_URL, { raw, ts: TS });
}

function bodyOf(res: LightMyRequestResponse): Record<string, unknown> {
  expect(res.statusCode).toBe(200);
  const body: unknown = res.json();
  if (typeof body !== 'object' || body === null) throw new Error('Antwort ist kein Objekt');
  return Object.fromEntries(Object.entries(body));
}

// Die Kennungen der Wahl aus dem Ergebnis, so wie die KI sie weitergibt.
function choiceIdsOf(res: LightMyRequestResponse): unknown {
  const result = bodyOf(res)['result'];
  return typeof result === 'object' && result !== null
    ? Reflect.get(result, 'choice_ids')
    : undefined;
}

beforeAll(async () => {
  migrator = await connectMigrator();
  const tenantA = (await seedTenant(migrator, { name: 'Test-Pizzeria Sorte A (erfunden)' })).id;
  const tenantB = (await seedTenant(migrator, { name: 'Test-Pizzeria Sorte B (erfunden)' })).id;
  for (const t of [tenantA, tenantB]) {
    await seedAlwaysOpen(migrator, t);
    await seedIntakeTablet(migrator, t);
  }
  const menuA = await seedMenu(migrator, tenantA);
  const drinksA = await seedCategory(migrator, tenantA, menuA, { name: 'Getränke' });
  canId = await seedItem(migrator, tenantA, drinksA, {
    name: 'Softdrink Dose',
    taxRate: 'standard',
  });
  canVariant = await seedVariant(migrator, tenantA, canId, {
    name: 'Standard',
    priceCents: CAN_PRICE,
  });
  const sortA = await seedChoiceGroup(migrator, tenantA, canId, { name: 'Sorte' });
  await seedChoice(migrator, tenantA, { itemId: canId, groupId: sortA, name: 'Cola' });
  orange = await seedChoice(migrator, tenantA, {
    itemId: canId,
    groupId: sortA,
    name: 'Orange',
    surchargeCents: ORANGE_SURCHARGE,
    sortOrder: 1,
  });

  // Das andere Restaurant fuehrt dieselbe Dose ohne die Sorte „Orange“.
  const menuB = await seedMenu(migrator, tenantB);
  const drinksB = await seedCategory(migrator, tenantB, menuB, { name: 'Getränke' });
  const canB = await seedItem(migrator, tenantB, drinksB, {
    name: 'Softdrink Dose',
    taxRate: 'standard',
  });
  await seedVariant(migrator, tenantB, canB, { name: 'Standard', priceCents: CAN_PRICE });
  const sortB = await seedChoiceGroup(migrator, tenantB, canB, { name: 'Sorte' });
  await seedChoice(migrator, tenantB, { itemId: canB, groupId: sortB, name: 'Zitrone' });

  agentA = (await seedVoiceAgent(migrator, tenantA)).providerAgentId;
  agentB = (await seedVoiceAgent(migrator, tenantB)).providerAgentId;
  app = buildApp({
    deps: movableClock(T0).deps,
    voice: { retellApiKeys: RETELL_KEYS, retellSourceIps: RETELL_SOURCE_IPS },
  });
});

afterAll(async () => {
  await app.close();
  await closeQuietly(migrator);
});

describe('POST /api/voice/retell/functions — a drink named by its flavour', () => {
  it('finds the drink with the flavour set, and the quote with those IDs carries the flavour', async () => {
    const callId = fakeProviderId('call_flavour');
    const checked = await ask('check_menu_item', { query: 'Orange' }, agentA, callId);
    expect(bodyOf(checked)).toMatchObject({
      ok: true,
      tool: 'check_menu_item',
      result: {
        outcome: 'found',
        item_id: canId,
        variant_id: canVariant,
        choice_ids: [orange],
        choice_names: ['Orange'],
        price_cents: CAN_PRICE + ORANGE_SURCHARGE,
      },
    });
    expect(bodyOf(checked)['say']).toEqual(expect.stringContaining('Orange'));

    const quoted = await ask(
      'quote_order',
      {
        order_type: 'pickup',
        items: [
          { item_id: canId, variant_id: canVariant, quantity: 1, choice_ids: choiceIdsOf(checked) },
        ],
        contact_name: 'Testkund',
      },
      agentA,
      callId,
    );
    expect(bodyOf(quoted)).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: {
        outcome: 'ok',
        total_cents: CAN_PRICE + ORANGE_SURCHARGE,
        lines: [{ item_name: 'Softdrink Dose', choice_names: ['Orange'] }],
      },
    });
  });

  it('finds no flavour of another restaurant', async () => {
    const res = await ask(
      'check_menu_item',
      { query: 'Orange' },
      agentB,
      fakeProviderId('call_flavour'),
    );
    expect(bodyOf(res)).toMatchObject({
      ok: true,
      tool: 'check_menu_item',
      result: { outcome: 'not_found' },
    });
  });
});
