import {
  createEventRegistry,
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_RETRY_BASE_DELAY_MS,
  DISPATCH_RETRY_MAX_DELAY_MS,
  dispatchRetryDelayMs,
  registerPrinter,
  requeueFailedDispatch,
  type EventRegistry,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createModuleRegistry } from '../src/modules.js';
import { manualTicker, type ManualTicker } from '../test/helpers/manual-ticker.js';
import { seedUser } from '@fluvo/db/testing';
import {
  seedAnnahmeCookie,
  seedDayRestaurant,
  type DemoRestaurant,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Abschnitt „Ereignis-Weg zu den Modulen" der Vorfuehrung (ADR 0056): Eine ueber die Route angelegte
// Bestellung erreicht ein angemeldetes Modul ueber den Verteiler-Takt des Servers, genau einmal; ein
// dauerhaft scheiternder Handler endet nach der Grenze sichtbar als `failed` und laesst sich nach dem
// Heilen per `requeueFailedDispatch` wieder anstossen. Der Takt wird von Hand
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
    `Jedes Ereignis bekommt beim Schreiben eine Outbox-Zeile. Ein Takt im Server stellt offene Zeilen den angemeldeten Modulen zu, je Restaurant unter dessen Mandanten, und markiert sie danach als zugestellt — genau einmal. Scheitert ein Modul, wird erneut versucht, zuerst nach ${DISPATCH_RETRY_BASE_DELAY_MS / 1000} s, danach jeweils doppelt so lange; nach ${DISPATCH_MAX_ATTEMPTS} Versuchen endet die Zeile sichtbar als „fehlgeschlagen", mit dem Code des Moduls, nie mit einer Meldung. Der Betreiber stößt sie danach je Bestellung wieder an (pnpm dispatch:requeue).`,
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

  ui.print(
    '\n   (3) Ein Modul, das absichtlich scheitert; die Uhr springt je Versuch genau auf den nächsten (10, 20, 40, 80 s):',
  );
  let healed = false;
  let deliveredAfterRequeue = 0;
  const failing = createEventRegistry();
  failing.module(DEMO_MODULE_KEY, (ctx) => {
    ctx.events.on('order.created', async () => {
      if (!healed) throw new Error('demo handler fails on purpose');
      deliveredAfterRequeue += 1;
    });
  });
  const clock = movableDeps(START);
  await withDispatchApp(r, failing, clock, ui, async (app, ticks) => {
    const orderId = await createOrderOverRoute(app, r, cookie, ui);
    let state: OutboxRow | undefined;
    for (let attempt = 1; attempt <= DISPATCH_MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 1) clock.advance(dispatchRetryDelayMs(attempt - 1));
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

    clock.advance(DISPATCH_RETRY_MAX_DELAY_MS);
    await ticks.fire();
    const settled = await createdOutbox(r.id, orderId);
    ui.check(
      settled?.status === 'failed' && settled.attempts === DISPATCH_MAX_ATTEMPTS,
      'Ein weiterer Takt versucht es nicht mehr; die Zeile bleibt sichtbar',
    );

    ui.print('\n   (4) Das Modul ist repariert; der Betreiber stößt die Bestellung wieder an:');
    healed = true;
    const requeued = await withTenant(r.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: orderId }),
    );
    ui.print(`       Wieder angestoßen: ${requeued.ok ? requeued.requeued : requeued.error}`);
    ui.print(`       Outbox danach: ${describeOutbox(await createdOutbox(r.id, orderId))}`);
    await ticks.fire();
    const recovered = await createdOutbox(r.id, orderId);
    ui.print(`       Nach dem nächsten Takt: ${describeOutbox(recovered)}`);
    ui.check(
      requeued.ok && requeued.requeued === 1,
      'Genau die gescheiterte Zustellung ist wieder wartend',
    );
    ui.check(
      recovered?.status === 'dispatched' && deliveredAfterRequeue === 1,
      'Der nächste Takt stellt sie zu, genau einmal',
    );
  });
}

type PrintJobRow = { id: string; copy_label: string; status: string; device_id: string };

async function printJobsOf(tenantId: string, orderId: string): Promise<readonly PrintJobRow[]> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<PrintJobRow>(sql`
      select id, copy_label, status, device_id
        from print_jobs
       where tenant_id = ${tenantId} and order_id = ${orderId}
       order by copy_label
    `);
    return res.rows;
  });
}

function printJobLines(jobs: readonly PrintJobRow[]): string {
  if (jobs.length === 0) return '       (keine Druckaufträge)';
  return jobs
    .map(
      (job) =>
        `       Auftrag ${short(job.id)}  Exemplar ${job.copy_label.padEnd(12)}  ${job.status}  Drucker ${short(job.device_id)}`,
    )
    .join('\n');
}

// Abschnitt „Druckaufträge beim Anlegen" (FA-06, ADR 0056 Punkt 6): Der Inhaber ordnet einen Drucker zu, die
// Annahme legt eine Lieferung von Hand an (gilt als quittiert, ADR 0010), der Verteiler-Takt stellt
// `order.created` an das Druck-Modul des Servers zu, und das legt je Exemplar einen wartenden Auftrag an.
export async function demoPrintJobs(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    29,
    'Druckaufträge beim Anlegen: das Druck-Modul am Verteiler',
    'Legt die Annahme eine Bestellung von Hand an, gilt sie als quittiert. Beim nächsten Takt bekommt das Druck-Modul das Ereignis und stellt je Exemplar einen Auftrag in die Warteschlange des ältesten Druckers: bei Lieferung „station" und „fahrer_kunde", sonst eines. Eine KI-Bestellung ohne Quittierung bekommt beim Anlegen keinen Auftrag. Ein zweiter Takt legt nichts nach.',
  );
  const r = await seedDayRestaurant(migrator, 'Pizzeria Druck Demo (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, START);
  const ownerId = await seedUser(migrator, r.id, {
    role: 'owner',
    pinHash: null,
    displayName: 'Inhaber Druck (erfunden)',
  });
  const clock = movableDeps(START);

  ui.print('\n   (1) Der Inhaber ordnet einen Drucker zu:');
  const printer = await withTenant(r.id, (tx) =>
    registerPrinter(
      tx,
      { role_of_caller: 'owner', actor: `user:${ownerId}`, label: 'Drucker Tresen (erfunden)' },
      clock.deps,
    ),
  );
  if (!printer.ok) throw new Error(`Drucker: Zuordnung abgelehnt (${printer.error})`);
  ui.print(
    `       Drucker ${short(printer.device_id)} angelegt (Token nur einmal ausgegeben, hier nicht gezeigt)`,
  );

  await withDispatchApp(r, createModuleRegistry(), clock, ui, async (app, ticks) => {
    ui.print('\n   (2) Lieferung von Hand anlegen, dann ein Takt:');
    const res = await ui.expectStatus('POST /api/orders (Lieferung)', 201, () =>
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload: {
          order_type: 'delivery',
          idempotency_key: `demo-druck-${randomUUID()}`,
          items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
          contact_name: 'Kunde Druck (erfunden)',
          delivery_address: {
            street: 'Druckerweg (erfunden)',
            house_number: '1',
            postal_code: '10115',
          },
        },
      }),
    );
    const body: unknown = res.json();
    const orderId =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'order_id') : undefined;
    if (typeof orderId !== 'string') throw new Error('Druck: Antwort ohne order_id');
    ui.print(`       Bestellung ${short(orderId)}; Aufträge vor dem Takt:`);
    ui.print(printJobLines(await printJobsOf(r.id, orderId)));

    await ticks.fire();
    const afterFirst = await printJobsOf(r.id, orderId);
    ui.print('       Aufträge nach dem Takt:');
    ui.print(printJobLines(afterFirst));
    ui.check(
      afterFirst.length === 2 &&
        afterFirst.map((job) => job.copy_label).join(',') === 'fahrer_kunde,station',
      'Zwei Aufträge: Exemplar „station" und „fahrer_kunde"',
    );
    ui.check(
      afterFirst.every((job) => job.status === 'queued' && job.device_id === printer.device_id),
      'Beide warten auf den zugeordneten Drucker',
    );

    ui.print('\n   (3) Ein zweiter Takt:');
    await ticks.fire();
    const afterSecond = await printJobsOf(r.id, orderId);
    ui.print(printJobLines(afterSecond));
    ui.check(
      afterSecond.length === 2 &&
        afterSecond.every((job, index) => job.id === afterFirst[index]?.id),
      'Weiter genau zwei Aufträge, kein zweiter Erstdruck',
    );

    // Ein simulierter Star-Drucker ueber die echte Route: Ausweis per HTTP Basic, nie in der URL (ADR 0058).
    ui.print('\n   (4) Der Drucker fragt ab, holt jeden Bon und bestätigt ihn (CloudPRNT):');
    const credentials = Buffer.from(`${printer.device_id}:${printer.token}`).toString('base64');
    const headers = { authorization: `Basic ${credentials}` };
    // Eigenes Verzeichnis, am Ende geloescht; die Bons tragen nur die erfundenen Daten der Vorfuehrung.
    const dir = await mkdtemp(join(tmpdir(), 'fluvo-demo-bon-'));
    try {
      await fetchAndConfirm(app, headers, dir, ui);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const printed = await printJobsOf(r.id, orderId);
    ui.print(printJobLines(printed));
    ui.check(
      printed.length === 2 && printed.every((job) => job.status === 'printed'),
      'Beide Aufträge sind gedruckt — erst nach der Bestätigung des Druckers',
    );
  });
}

// Zwei Takte eines simulierten Druckers: Abfrage, Abholen (Bytes in eine Datei), Bestaetigen mit `200 OK`.
async function fetchAndConfirm(
  app: ReturnType<typeof buildApp>,
  headers: Readonly<Record<string, string>>,
  dir: string,
  ui: DemoUi,
): Promise<void> {
  for (let copy = 1; copy <= 2; copy += 1) {
    const poll = await ui.expectStatus('POST /api/cloudprnt', 200, () =>
      app.inject({
        method: 'POST',
        url: '/api/cloudprnt',
        headers,
        payload: { statusCode: '200%20OK' },
      }),
    );
    ui.print(`       Abfrage: ${poll.body}`);
    const fetched = await ui.expectStatus('GET /api/cloudprnt', 200, () =>
      app.inject({ method: 'GET', url: '/api/cloudprnt', headers }),
    );
    const file = join(dir, `bon-${copy}.stp`);
    await writeFile(file, fetched.rawPayload);
    ui.print(
      `       Bon ${copy}: ${fetched.rawPayload.length} Bytes StarPRNT in eine Datei geschrieben (am Ende wieder gelöscht)`,
    );
    await ui.expectStatus('DELETE /api/cloudprnt', 200, () =>
      app.inject({ method: 'DELETE', url: '/api/cloudprnt?code=200%20OK', headers }),
    );
  }
}
