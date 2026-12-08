import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createRetellAgentAdmin,
  createVoiceAgent,
  publishVoiceAgent,
  syncVoiceAgent,
} from '@fluvo/module-voice';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_KEY, RetellEmulator, numbersIn, stringsIn } from './helpers/retell-fetch.js';
import { asOwner, renameDish, seedRestaurant, syncDeps, type Dish } from './helpers/sync-db.js';

// Der ganze Weg vom Restaurant bis zu den Anfragen an Retell, mit echtem Adapter über eine Nachbildung der API und echter
// Datenbank: Zu Retell gehen Namen, aber keine Preise, keine Verfügbarkeit und keine Rufnummer — auch nicht die des
// Restaurants. Erfundene Namen, Preise und Rufnummer.

const NOW = new Date('2026-12-04T09:00:00.000Z');
const PHONE = '+49 30 23125 199';
const DISHES: readonly Dish[] = [
  { name: 'Pizza Probe (erfunden)', priceCents: 750 },
  { name: 'Pizza Muster (erfunden)', priceCents: 1234 },
];
const AMOUNTS = ['7,50', '7.50', '12,34', '12.34'];
const CENTS = [750, 1234];

let migrator: DbClient;

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('what reaches Retell from a restaurant', () => {
  it('names only: no amount, no availability, no phone number in any request', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Weg zu Retell (erfunden)', DISHES);
    await asOwner(migrator, t, 'update tenants set phone = $1', [PHONE]);
    await asOwner(migrator, t, 'update menu_items set available = false where name = $1', [
      'Pizza Muster (erfunden)',
    ]);
    const emu = new RetellEmulator();
    const admin = createRetellAgentAdmin({
      apiKey: ADMIN_KEY,
      fetch: emu.fetch,
      now: () => NOW.getTime(),
    });
    const deps = syncDeps(admin, () => NOW);

    expect(await createVoiceAgent(deps, t)).toMatchObject({ ok: true, status: 'synced' });
    expect(await publishVoiceAgent(deps, t)).toMatchObject({ ok: true, status: 'published' });
    await renameDish(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    expect(await syncVoiceAgent(deps, t, { trigger: 'command' })).toMatchObject({
      ok: true,
      outcome: 'written',
      status: 'synced',
    });

    const bodies = emu.requests.map((r) => r.body).filter((body) => body !== undefined);
    expect(bodies.length).toBeGreaterThan(0);
    const texts = bodies.flatMap(stringsIn);
    expect(texts).toContain('Pizza Neu (erfunden)');
    // Gerade nicht verfügbar heißt nicht gestrichen: Der Name bleibt in der Hörhilfe.
    expect(texts).toContain('Pizza Muster (erfunden)');
    for (const text of texts) {
      for (const amount of AMOUNTS) expect(text).not.toContain(amount);
      expect(text).not.toMatch(/€|\bEUR\b|\bEuro\b/i);
      expect(text).not.toContain('23125');
      expect(text).not.toMatch(/(?:\+|\b0)\d(?:[ /()-]{0,3}\d){5,}/);
    }
    for (const cents of CENTS) expect(bodies.flatMap(numbersIn)).not.toContain(cents);
    for (const request of emu.requests) expect(request.url).not.toContain('23125');
  });
});
