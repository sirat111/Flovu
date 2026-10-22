import { acknowledgeOrder, cancelOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { OrderHistoryResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  seedAnnahmeCookie,
  seedDayRestaurant,
  type DemoRestaurant,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Abschnitt „Verlauf" der Vorfuehrung: der Verlauf einer stornierten Bestellung (Art, Zeit, Akteur nur
// als Art, Grund als Code) und die Drossel der Rufnummern-Suche. Die Ausgabe nennt keine Personendaten
// und keine Akteur-ID.

// Dienstag 2026-10-13, 12:00 Europe/Berlin: der Verlauf haengt nicht am Geschaeftstag, darum eine feste
// Uhr — so bleibt auch die Drossel ohne echte Wartezeit vorfuehrbar.
const NOW = new Date('2026-10-13T10:00:00.000Z');
const STAFF_ACTOR = `user:${randomUUID()}`;
const SEARCH_LIMIT = 30;

async function placeVoiceOrder(r: DemoRestaurant, label: string): Promise<string> {
  // Der KI-Kanal meldet kein `acknowledged`: die Bestellung entsteht unquittiert.
  const result = await withTenant(r.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'takeaway',
        channel: 'voice',
        actor: 'voice',
        idempotency_key: `demo-history-${label}-${randomUUID()}`,
        contact_name: 'Anrufer Verlauf (erfunden)',
        items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
      },
      clockAt(NOW),
    ),
  );
  if (!result.ok)
    throw new Error(`Verlauf: Bestellung „${label}" nicht angelegt (${result.error})`);
  return result.order_id;
}

export async function demoHistory(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    23,
    'Verlauf einer Bestellung und die Bremse der Rufnummern-Suche',
    'Der Verlauf zeigt, was mit einer Bestellung geschah: angelegt (mit Kanal), quittiert, storniert (mit Grund als Code) — wer gehandelt hat, nur als Art (KI, Mitarbeiter), nie mit Namen oder ID. Eine fremde Bestellung ist wie unbekannt (404). Die Suche nach dem Rufnummern-Ende ist je Gerät auf 30 Anfragen pro Minute begrenzt; eine Neuanmeldung gibt kein frisches Budget.',
  );
  const r = await seedDayRestaurant(migrator, 'Pizzeria Verlauf Demo (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, NOW);
  const orderId = await placeVoiceOrder(r, 'cancelled');
  const acknowledged = await withTenant(r.id, (tx) =>
    acknowledgeOrder(tx, { order_id: orderId, role: 'annahme', actor: STAFF_ACTOR }, clockAt(NOW)),
  );
  if (!acknowledged.ok)
    throw new Error(`Verlauf: Quittieren fehlgeschlagen (${acknowledged.error})`);
  const cancelled = await withTenant(r.id, (tx) =>
    cancelOrder(
      tx,
      { order_id: orderId, role: 'annahme', actor: STAFF_ACTOR, reason: 'kunde_abgesagt' },
      clockAt(NOW),
    ),
  );
  if (!cancelled.ok) throw new Error(`Verlauf: Storno fehlgeschlagen (${cancelled.error})`);

  const foreign = await seedDayRestaurant(migrator, 'Pizzeria Verlauf Fremd (erfunden)');
  const foreignOrderId = await placeVoiceOrder(foreign, 'foreign');

  const app = buildApp({ deps: clockAt(NOW) });
  try {
    ui.print('\n   (1) Verlauf einer stornierten Bestellung:');
    const res = await ui.expectStatus('GET /api/orders/:id/history', 200, () =>
      app.inject({ method: 'GET', url: `/api/orders/${orderId}/history`, headers: { cookie } }),
    );
    const { entries } = OrderHistoryResponseSchema.parse(res.json());
    for (const entry of entries) {
      const extra =
        entry.reason_code !== null
          ? ` · Grund: ${entry.reason_code}`
          : entry.type === 'order.created' && entry.channel !== undefined
            ? ` · Kanal: ${entry.channel}`
            : '';
      ui.print(`       • ${entry.type} · ${entry.actor_kind}${extra}`);
    }
    ui.check(
      entries.map((e) => e.type).join(' → ') ===
        'order.created → order.acknowledged → order.cancelled',
      'Angelegt → quittiert → storniert, in dieser Reihenfolge',
    );
    ui.check(
      entries.map((e) => e.actor_kind).join(',') === 'voice,staff,staff',
      'Akteure nur als Art: KI, Mitarbeiter, Mitarbeiter',
    );
    ui.check(
      entries.at(-1)?.reason_code === 'kunde_abgesagt',
      'Storno trägt seinen Grund als Code',
    );
    ui.check(
      !res.body.includes(STAFF_ACTOR) && !res.body.includes('"actor"'),
      'Keine Akteur-ID und kein Payload in der Antwort',
    );

    ui.print('\n   (2) Verlauf einer Bestellung eines anderen Restaurants:');
    await ui.expectStatus('GET /api/orders/:id/history auf eine fremde Bestellung', 404, () =>
      app.inject({
        method: 'GET',
        url: `/api/orders/${foreignOrderId}/history`,
        headers: { cookie },
      }),
    );

    ui.print(`\n   (3) ${SEARCH_LIMIT} Suchen in einer Minute, dann eine weitere:`);
    const search = () =>
      app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie },
        payload: { phone_suffix: '987' },
      });
    const codes: number[] = [];
    for (let i = 0; i < SEARCH_LIMIT; i += 1) codes.push((await search()).statusCode);
    ui.check(
      codes.every((code) => code === 200),
      `Alle ${SEARCH_LIMIT} Suchen beantwortet (200)`,
    );
    const limited = await ui.expectStatus(`Suche Nr. ${SEARCH_LIMIT + 1}`, 429, search);
    ui.check(
      limited.body === '{"error":"too_many_requests"}',
      'Gebremst mit festem Text, ohne den Suchbegriff',
    );
    ui.check(
      limited.headers['retry-after'] === '60',
      'Retry-After nennt die Sekunden bis zum Ende des Fensters (60)',
    );
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
