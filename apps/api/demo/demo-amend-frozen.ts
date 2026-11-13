import {
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Ändern laesst unveraenderte Positionen eingefroren" der Vorfuehrung (ADR 0022, Nachtrag 2026-11-13):
// Nach dem Anlegen wird ein Gericht „momentan aus" geschaltet und teurer. Eine Position ergaenzen geht trotzdem,
// die alte Position behaelt Preis und Stand; nur eine neue Position desselben Gerichts wird abgelehnt. Die Ausgabe
// nennt nur Betraege, Codes und gekuerzte IDs.

type Path = readonly (string | number)[];

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function valueAt(body: unknown, path: Path): unknown {
  let current: unknown = body;
  for (const key of path) {
    if (typeof current !== 'object' || current === null || !(key in current)) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

function numberAt(body: unknown, path: Path): number | null {
  const value = valueAt(body, path);
  return typeof value === 'number' ? value : null;
}

export async function demoAmendFrozen(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    30,
    'Ändern lässt unveränderte Positionen eingefroren',
    'Eine offene Bestellung wird geändert, nachdem ein Gericht „momentan aus“ geschaltet und teurer wurde. Die unberührte Position geht als Verweis auf ihre eingefrorene Zeile hinaus: Sie behält Preis und Stand, die Änderung geht durch. Nur neue und geänderte Positionen werden gegen die aktuelle Karte geprüft. Vorschau und Speichern nennen dieselbe Summe.',
  );
  const now = new Date();
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Einfrieren (erfunden)' });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Einfrieren (erfunden)',
    variantName: 'normal',
    priceCents: 900,
  });
  const drink = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Limonade Einfrieren (erfunden)',
    variantName: '0,33 l',
    priceCents: 250,
  });
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);
  const app = buildApp({ deps: clockAt(now) });
  const post = (url: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url, headers: { cookie }, payload });
  const full = (item: { itemId: string; variantId: string }, quantity: number) => ({
    item_id: item.itemId,
    variant_id: item.variantId,
    quantity,
  });
  const linesOf = (orderId: string, revision: number): Promise<readonly unknown[]> =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(
        `select position_no, quantity, unit_price_cents::int as unit_price_cents,
                line_total_cents::int as line_total_cents
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  const totalOf = (orderId: string): Promise<number | null> =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(
        `select total_cents::int as total_cents from orders where id = $1`,
        [orderId],
      );
      return numberAt(res.rows[0], ['total_cents']);
    });

  try {
    ui.print('\n   (1) Abholung, 2 × Pizza zu 9,00 € = 18,00 €:');
    const created = await ui.expectStatus('POST /api/orders', 201, () =>
      post('/api/orders', {
        order_type: 'pickup',
        idempotency_key: `demo-einfrieren-${randomUUID()}`,
        items: [full(pizza, 2)],
      }),
    );
    const orderId = valueAt(created.json(), ['order_id']);
    if (typeof orderId !== 'string') throw new Error('Antwort ohne order_id');
    const amendUrl = `/api/orders/${orderId}/amend`;
    const amendLabel = `POST /api/orders/${orderId.slice(0, 8)}…/amend`;

    ui.print('\n   (2) Die Pizza wird „momentan aus“ geschaltet und kostet jetzt 11,00 €.');
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update menu_items set available = false where id = $1`, [pizza.itemId]);
      await migrator.query(`update menu_item_variants set price_cents = 1100 where id = $1`, [
        pizza.variantId,
      ]);
    });

    ui.print('\n   (3) Vorschau „eine Limonade dazu“; die Pizza ist als unberührt genannt:');
    const preview = await ui.expectStatus('POST /api/orders/preview', 200, () =>
      post('/api/orders/preview', {
        order_type: 'pickup',
        items: [full(pizza, 2), full(drink, 1)],
        amend: {
          order_id: orderId,
          expected_revision: 1,
          carried: [{ item_index: 0, from_position_no: 1 }],
        },
      }),
    );
    const previewTotal = numberAt(preview.json(), ['quote', 'charge', 'computed_total_cents']);
    ui.print(`       Summe der Vorschau: ${previewTotal === null ? '—' : euro(previewTotal)}`);
    ui.check(previewTotal === 2050, 'Vorschau: 2 × 9,00 € eingefroren + 2,50 € neu = 20,50 €');

    ui.print('\n   (4) Speichern: Pizza als Verweis auf Position 1, Limonade als neue Position:');
    await ui.expectStatus(amendLabel, 200, () =>
      post(amendUrl, {
        idempotency_key: `demo-einfrieren-aendern-${randomUUID()}`,
        expected_revision: 1,
        items: [{ from_position_no: 1, quantity: 2 }, full(drink, 1)],
      }),
    );
    const lines = await linesOf(orderId, 2);
    for (const line of lines) {
      ui.print(
        `       Fassung 2, Position ${numberAt(line, ['position_no'])}: ` +
          `${numberAt(line, ['quantity'])} × ${euro(numberAt(line, ['unit_price_cents']) ?? 0)} = ` +
          `${euro(numberAt(line, ['line_total_cents']) ?? 0)}`,
      );
    }
    ui.check(
      numberAt(lines[0], ['unit_price_cents']) === 900 &&
        numberAt(lines[0], ['line_total_cents']) === 1800,
      'Die Pizza behält 9,00 € je Stück, obwohl sie aus ist und auf der Karte 11,00 € kostet',
    );
    ui.check((await totalOf(orderId)) === previewTotal, 'Gespeicherte Summe = Summe der Vorschau');

    ui.print('\n   (5) Eine weitere Pizza als neue Position — sie wird gegen die Karte geprüft:');
    const rejected = await ui.expectStatus(amendLabel, 409, () =>
      post(amendUrl, {
        idempotency_key: `demo-einfrieren-aendern-${randomUUID()}`,
        expected_revision: 2,
        items: [
          { from_position_no: 1, quantity: 2 },
          { from_position_no: 2, quantity: 1 },
          full(pizza, 1),
        ],
      }),
    );
    ui.print(`       Code: ${String(valueAt(rejected.json(), ['error']))}`);
    ui.check(
      valueAt(rejected.json(), ['error']) === 'item_unavailable',
      'Abgelehnt mit item_unavailable',
    );
    ui.check((await linesOf(orderId, 3)).length === 0, 'Nichts geschrieben: keine Fassung 3');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
