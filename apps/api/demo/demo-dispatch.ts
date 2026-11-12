import {
  createEventRegistry,
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_RETRY_DELAY_MS,
  type EventRegistry,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { manualTicker, type ManualTicker } from '../test/helpers/manual-ticker.js';
import {
  seedAnnahmeCookie,
  seedDayRestaurant,
  type DemoRestaurant,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Abschnitt „Ereignis-Weg zu den Modulen" der Vorfuehrung (ADR 0056): Eine ueber die Route angelegte
// Bestellung erreicht ein angemeldetes Modul ueber den Verteiler-Takt des Servers, genau einmal; ein
// dauerhaft scheiternder Handler endet nach der Grenze sichtbar als `failed`. Der Takt wird von Hand
// ausgeloest, die Uhr von Hand vorgestellt: keine Wartezeit. Das Pruef-Modul `demo` gehoert nur zur
// Vorfuehrung, nicht zu den Modulen des Servers. Die Ausgabe nennt nur gekuerzte IDs.

const START = new Date('2026-10-13T10:00:00.000Z');
const INTERVAL_MS = 1_000;
const DEMO_MODULE_KEY = 'demo';

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

interface MovableDeps {
  readonly deps: {
    readonly now: () => Date;
    readonly newId: () => string;
    readonly randomBytes: (size: number) => Buffer;
  };
  advance(ms: number): void;
}

function movableDeps(start: Date): MovableDeps {
  let now = start;
  return {
    deps: { now: () => now, newId: () => randomUUID(), randomBytes: (size) => randomBytes(size) },
    advance(ms) {
      now = new Date(now.getTime() + ms);
    },
  };
}

type OutboxRow = { status: string; attempts: number; last_error_code: string | null };

async function createdOutbox(tenantId: string, orderId: string): Promise<OutboxRow | undefined> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<OutboxRow>(sql`
      select d.status, d.attempts, d.last_error_code
        from event_dispatch d
        join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
       where e.order_id = ${orderId} and e.type = 'order.created'
    `);
    return res.rows[0];
  });
}

function describeOutbox(row: OutboxRow | undefined): string {
  if (row === undefined) return 'keine Outbox-Zeile';
  const code = row.last_error_code === null ? '' : `, Code ${row.last_error_code}`;
  return `${row.status}, Versuche ${row.attempts}${code}`;
}

async function withDispatchApp<T>(
  r: DemoRestaurant,
  registry: EventRegistry,
  clock: MovableDeps,
  ui: DemoUi,
  run: (app: ReturnType<typeof buildApp>, ticks: ManualTicker) => Promise<T>,
): Promise<T> {
  const ticks = manualTicker();
  // Nur das eigene Restaurant: offene Zeilen frueherer Abschnitte bleiben unberuehrt.
  const app = buildApp({
    deps: clock.deps,
    dispatch: {
      intervalMs: INTERVAL_MS,
      ticker: ticks.ticker,
      registry,
      listTenants: () => Promise.resolve([r.id]),
    },
  });
  try {
    await app.ready();
    return await run(app, ticks);
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

async function createOrderOverRoute(
  app: ReturnType<typeof buildApp>,
  r: DemoRestaurant,
  cookie: string,
  ui: DemoUi,
): Promise<string> {
  const res = await ui.expectStatus('POST /api/orders', 201, () =>
    app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `demo-dispatch-${randomUUID()}`,
        items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
        contact_name: 'Kunde Verteiler (erfunden)',
      },
    }),
  );
  const body: unknown = res.json();
  const orderId =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'order_id') : undefined;
  if (typeof orderId !== 'string') throw new Error('Verteiler: Antwort ohne order_id');
  return orderId;
}

export async function demoDispatch(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    28,
    'Ereignis-Weg zu den Modulen: der Verteiler-Takt im Server',
    `Jedes Ereignis bekommt beim Schreiben eine Outbox-Zeile. Ein Takt im Server stellt offene Zeilen den angemeldeten Modulen zu, je Restaurant unter dessen Mandanten, und markiert sie danach als zugestellt — genau einmal. Scheitert ein Modul, wird im Abstand von ${DISPATCH_RETRY_DELAY_MS / 1000} s erneut versucht; nach ${DISPATCH_MAX_ATTEMPTS} Versuchen endet die Zeile sichtbar als „fehlgeschlagen", mit dem Code des Moduls, nie mit einer Meldung.`,
  );
  const r = await seedDayRestaurant(migrator, 'Pizzeria Verteiler Demo (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, START);

  const delivered: string[] = [];
  const recording = createEventRegistry();
  recording.module(DEMO_MODULE_KEY, (ctx) => {
    ctx.events.on('order.created', async (_tx, event) => {
      delivered.push(event.id);
      ui.print(
        `       → Modul „${DEMO_MODULE_KEY}": Ereignis ${event.type} zugestellt (Bestellung ${short(event.order_id ?? '')})`,
      );
    });
  });

  await withDispatchApp(r, recording, movableDeps(START), ui, async (app, ticks) => {
    ui.print('\n   (1) Bestellung anlegen, dann ein Takt:');
    const orderId = await createOrderOverRoute(app, r, cookie, ui);
    ui.print(`       Outbox vor dem Takt: ${describeOutbox(await createdOutbox(r.id, orderId))}`);
    await ticks.fire();
    const afterFirst = await createdOutbox(r.id, orderId);
    ui.print(`       Outbox nach dem Takt: ${describeOutbox(afterFirst)}`);
    ui.check(delivered.length === 1, 'Das Modul hat das Ereignis order.created bekommen');
    ui.check(afterFirst?.status === 'dispatched', 'Die Outbox-Zeile ist als zugestellt markiert');

    ui.print('\n   (2) Ein zweiter Takt:');
    await ticks.fire();
    ui.check(delivered.length === 1, 'Keine zweite Zustellung desselben Ereignisses');
  });

  ui.print('\n   (3) Ein Modul, das absichtlich scheitert; die Uhr läuft je Versuch 10 s vor:');
  const failing = createEventRegistry();
  failing.module(DEMO_MODULE_KEY, (ctx) => {
    ctx.events.on('order.created', async () => {
      throw new Error('demo handler fails on purpose');
    });
  });
  const clock = movableDeps(START);
  await withDispatchApp(r, failing, clock, ui, async (app, ticks) => {
    const orderId = await createOrderOverRoute(app, r, cookie, ui);
    let state: OutboxRow | undefined;
    for (let attempt = 1; attempt <= DISPATCH_MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 1) clock.advance(DISPATCH_RETRY_DELAY_MS);
      await ticks.fire();
      state = await createdOutbox(r.id, orderId);
      ui.print(`       Takt ${attempt}: ${describeOutbox(state)}`);
    }
    ui.check(
      state?.status === 'failed' && state.attempts === DISPATCH_MAX_ATTEMPTS,
      `Nach ${DISPATCH_MAX_ATTEMPTS} Versuchen fehlgeschlagen, Code ${state?.last_error_code ?? '–'}`,
    );
    ui.check(
      state?.last_error_code === `${DEMO_MODULE_KEY}:handler_failed`,
      'Der Code nennt nur das Modul, nicht die Fehlermeldung',
    );

    clock.advance(DISPATCH_RETRY_DELAY_MS);
    await ticks.fire();
    const settled = await createdOutbox(r.id, orderId);
    ui.check(
      settled?.status === 'failed' && settled.attempts === DISPATCH_MAX_ATTEMPTS,
      'Ein weiterer Takt versucht es nicht mehr; die Zeile bleibt sichtbar',
    );
  });
}
