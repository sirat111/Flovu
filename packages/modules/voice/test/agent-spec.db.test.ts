import { agentSpecFingerprint, readAgentSpec } from '@fluvo/module-voice';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { AgentSpec } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Spezifikation eines Agenten aus der Datenbank, als `fluvo_app` unter RLS (ADR 0068 Punkt 3 und 6): Name des
// Restaurants und Namensliste der Karte. Der Fingerabdruck ändert sich, wenn ein Gericht umbenannt oder entfernt wird,
// nicht aber, wenn es gerade nicht verfügbar ist oder sich sein Preis ändert. Restaurant B bleibt bei allem unberührt.
// Erfundene Namen.

const OPTIONS = {
  role: 'order',
  templateVersion: 1,
  serverBaseUrl: 'https://fluvo-test.invalid',
} as const;

let migrator: DbClient;
let a: string;
let b: string;

async function seedRestaurant(name: string, dishes: readonly string[]): Promise<string> {
  const t = (await seedTenant(migrator, { name })).id;
  const menu = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
  for (const [i, dish] of dishes.entries()) {
    const item = await seedItem(migrator, t, pizza, { name: dish, sortOrder: i });
    await seedVariant(migrator, t, item, { name: 'klein', priceCents: 800 + i });
  }
  return t;
}

const spec = (tenantId: string): Promise<AgentSpec> =>
  withTenant(tenantId, (tx) => readAgentSpec(tx, OPTIONS));

const fingerprint = async (tenantId: string): Promise<string> =>
  agentSpecFingerprint(await spec(tenantId));

async function change(tenantId: string, statement: string, params: readonly unknown[]) {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(statement, [...params]);
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seedRestaurant('Trattoria Spec A (erfunden)', [
    'Pizza Probe (erfunden)',
    'Pizza Muster (erfunden)',
    'Pizza Weg (erfunden)',
  ]);
  b = await seedRestaurant('Trattoria Spec B (erfunden)', [
    'Pizza Probe (erfunden)',
    'Pizza Fremd (erfunden)',
  ]);
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('readAgentSpec', () => {
  it('reads the restaurant name and the names of its menu', async () => {
    expect(await spec(a)).toEqual({
      role: 'order',
      restaurant_name: 'Trattoria Spec A (erfunden)',
      menu_names: [
        'klein',
        'Pizza (erfunden)',
        'Pizza Muster (erfunden)',
        'Pizza Probe (erfunden)',
        'Pizza Weg (erfunden)',
      ],
      // Für die Anweisungen: die Gerichte und die eine Größe getrennt.
      prompt_dish_names: [
        'Pizza Muster (erfunden)',
        'Pizza Probe (erfunden)',
        'Pizza Weg (erfunden)',
      ],
      prompt_size_names: ['klein'],
      category_names: ['Pizza (erfunden)'],
      template_version: 1,
      server_base_url: 'https://fluvo-test.invalid',
    });
  });

  it('shows restaurant B nothing of restaurant A', async () => {
    const seenByB = await spec(b);
    expect(seenByB.restaurant_name).toBe('Trattoria Spec B (erfunden)');
    expect(seenByB.menu_names).toEqual([
      'klein',
      'Pizza (erfunden)',
      'Pizza Fremd (erfunden)',
      'Pizza Probe (erfunden)',
    ]);
  });

  it('keeps the fingerprint when a dish is switched off or its price changes', async () => {
    const t = await seedRestaurant('Trattoria Spec Aus (erfunden)', [
      'Pizza Probe (erfunden)',
      'Pizza Muster (erfunden)',
    ]);
    const before = await fingerprint(t);
    await change(t, `update menu_items set available = false where name = $1`, [
      'Pizza Probe (erfunden)',
    ]);
    await change(
      t,
      `update menu_item_variants set price_cents = price_cents + 100
        where item_id = (select id from menu_items where name = $1)`,
      ['Pizza Muster (erfunden)'],
    );
    expect(await fingerprint(t)).toBe(before);
  });

  it('changes the fingerprint when a dish is renamed or archived, and leaves B alone', async () => {
    const t = await seedRestaurant('Trattoria Spec Wechsel (erfunden)', [
      'Pizza Probe (erfunden)',
      'Pizza Muster (erfunden)',
      'Pizza Weg (erfunden)',
    ]);
    const other = await seedRestaurant('Trattoria Spec Daneben (erfunden)', [
      'Pizza Probe (erfunden)',
      'Pizza Muster (erfunden)',
      'Pizza Weg (erfunden)',
    ]);
    const before = await fingerprint(t);
    const beforeOther = await fingerprint(other);

    await change(t, `update menu_items set name = $1 where name = $2`, [
      'Pizza Umbenannt (erfunden)',
      'Pizza Muster (erfunden)',
    ]);
    const renamed = await fingerprint(t);
    expect(renamed).not.toBe(before);

    await change(t, `update menu_items set archived_at = now() where name = $1`, [
      'Pizza Weg (erfunden)',
    ]);
    expect(await fingerprint(t)).not.toBe(renamed);
    expect((await spec(t)).menu_names).not.toContain('Pizza Weg (erfunden)');

    expect(await fingerprint(other)).toBe(beforeOther);
    expect((await spec(other)).menu_names).toEqual([
      'klein',
      'Pizza (erfunden)',
      'Pizza Muster (erfunden)',
      'Pizza Probe (erfunden)',
      'Pizza Weg (erfunden)',
    ]);
  });
});
