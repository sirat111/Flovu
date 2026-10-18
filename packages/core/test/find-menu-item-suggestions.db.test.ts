import { findMenuItemSuggestions } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// AP-032, Schritt 3: `findMenuItemSuggestions(tx, query, limit?)` im Kern. Die Suche laeuft INNERHALB
// `withTenant` (als fluvo_app, RLS), liest die aktiven Artikel der EIGENEN Karte und filtert sie im
// Code mit `normalizeSearchText` — eine Normalisierung, keine zweite in SQL (Jarvis-Vereinfachung).
//
// Vertrag fuer die Bau-Phase (@fluvo/core):
//   findMenuItemSuggestions(tx, query: string, limit?: number):
//     Promise<readonly { item_id: string; name: string; item_number: string | null }[]>
//
// Regeln (Abnahmekriterium „Artikelsuche"):
//   - Eingabe mit normalizeSearchText normalisiert; leer → [].
//   - Nummern-Treffer per PRAEFIX der Nummer ZUERST („23" → „23", „23a", nicht „123"),
//   - danach Namens-Treffer am WORTANFANG (E2: „sala" findet „Pizza Salami", „ala" nicht),
//   - Gross/klein und ß/ss egal,
//   - ein Artikel, der beides trifft, erscheint NUR EINMAL (unter der Nummer),
//   - archivierte Artikel nicht, nur die eigene Karte (Zwei-Tenant).
//
// SORTIERUNG (im Test festgelegt, Begruendung): innerhalb der Nummern-Gruppe aufsteigend nach der
// normalisierten Nummer, innerhalb der Namens-Gruppe aufsteigend nach dem normalisierten Namen —
// stabil und fuer den Menschen vorhersehbar (kurze Nummer vor laengerer, Alphabet beim Namen).
//
// Erfundene, erkennbar unechte Artikelnamen/-nummern; keine Personendaten.

type Suggestion = {
  readonly item_id: string;
  readonly name: string;
  readonly item_number: string | null;
};

describe('findMenuItemSuggestions (within withTenant, own menu only)', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  // Tenant A
  let aMargherita: string; // number 23
  let aSalami: string; // number 23a
  let aCalzone: string; // number 123
  let aWeisswurst: string; // no number, name starts "Weißwurst..."
  let aPiccante: string; // number PI2 — matches both number and name for query "pi"
  let aArchived: string; // number 23z, archived → excluded
  // Tenant B (same number and name as A, must stay invisible to A)
  let bMargherita: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });

    const menuA = await seedMenu(migrator, tenantA.id);
    const categoryA = await seedCategory(migrator, tenantA.id, menuA);
    aMargherita = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Pizza Margherita (erfunden)',
      itemNumber: '23',
    });
    aSalami = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Pizza Salami (erfunden)',
      itemNumber: '23a',
    });
    aCalzone = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Calzone (erfunden)',
      itemNumber: '123',
    });
    aWeisswurst = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Weißwurst-Teller (erfunden)',
    });
    aPiccante = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Pizza Piccante (erfunden)',
      itemNumber: 'PI2',
    });
    aArchived = await seedItem(migrator, tenantA.id, categoryA, {
      name: 'Pizza Archiviert (erfunden)',
      itemNumber: '23z',
      archivedAt: '2026-10-01T00:00:00.000Z',
    });

    const menuB = await seedMenu(migrator, tenantB.id);
    const categoryB = await seedCategory(migrator, tenantB.id, menuB, {
      name: 'Pizza B (erfunden)',
    });
    bMargherita = await seedItem(migrator, tenantB.id, categoryB, {
      name: 'Pizza Margherita (erfunden)',
      itemNumber: '23',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function search(tenantId: string, query: string, limit?: number): Promise<readonly Suggestion[]> {
    return withTenant(tenantId, (tx) => findMenuItemSuggestions(tx, query, limit));
  }

  it('returns an empty list for an empty or whitespace query', async () => {
    expect(await search(tenantA.id, '')).toHaveLength(0);
    expect(await search(tenantA.id, '   ')).toHaveLength(0);
  });

  it('matches numbers by prefix first ("23" → 23, 23a; not 123), sorted by number', async () => {
    const res = await search(tenantA.id, '23');
    const ids = res.map((r) => r.item_id);
    expect(ids).toEqual([aMargherita, aSalami]); // number group, ascending by number
    expect(res.map((r) => r.item_number)).toEqual(['23', '23a']);
    expect(ids).not.toContain(aCalzone); // 123 is not a prefix hit for "23"
  });

  it('excludes archived items (23z is archived, not suggested for "23")', async () => {
    const res = await search(tenantA.id, '23');
    expect(res.map((r) => r.item_id)).not.toContain(aArchived);
  });

  it('matches a name at a word start (E2: "sala" finds Pizza Salami, "ala" does not)', async () => {
    const hit = await search(tenantA.id, 'sala');
    expect(hit.map((r) => r.item_id)).toContain(aSalami);
    const miss = await search(tenantA.id, 'ala');
    expect(miss.map((r) => r.item_id)).not.toContain(aSalami);
  });

  it('is case- and ß/ss-insensitive on names ("weiss"/"WEISS" find Weißwurst-Teller)', async () => {
    for (const q of ['weiss', 'WEISS']) {
      const res = await search(tenantA.id, q);
      const found = res.find((r) => r.item_id === aWeisswurst);
      expect(found, q).toBeDefined();
      expect(found?.item_number).toBeNull(); // name-only hit, no number
    }
  });

  it('lists an item that matches both number and name only once, in the number group', async () => {
    // Query "pi": number PI2 matches by prefix; the name "Pizza Piccante" also starts words with "pi".
    const res = await search(tenantA.id, 'pi');
    const piccante = res.filter((r) => r.item_id === aPiccante);
    expect(piccante).toHaveLength(1); // not duplicated
    expect(res[0]?.item_id).toBe(aPiccante); // number group precedes name-only hits
  });

  it('suggests only the own menu (two tenants with the same number and name)', async () => {
    const forA = await search(tenantA.id, '23');
    const idsA = forA.map((r) => r.item_id);
    expect(idsA).toContain(aMargherita);
    expect(idsA).not.toContain(bMargherita);

    const forB = await search(tenantB.id, '23');
    const idsB = forB.map((r) => r.item_id);
    expect(idsB).toContain(bMargherita);
    expect(idsB).not.toContain(aMargherita);
  });

  it('caps the result at the given limit', async () => {
    const one = await search(tenantA.id, 'pizza', 1);
    expect(one).toHaveLength(1);
  });
});
