import { createEventRegistry } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '../src/index.js';

// Geruest des Druck-Moduls (ADR 0056 Punkt 4): Es meldet sich mit seinem Entitlement-Schluessel am
// Verteiler an. `apps/api` ruft die Anmeldung; das Modul selbst kennt nur `ModuleContext` aus dem Kern.
// Es hört auf `order.created` (Druckaufträge beim Anlegen), `order.acknowledged` (Druckaufträge einer nicht quittiert
// angelegten Bestellung, sobald sie quittiert ist, ADR 0010), `order.printed_unacknowledged` (Druckaufträge, wenn niemand
// rechtzeitig quittiert, FA-06 2a), `order.reprinted` (Nachdruck eines Exemplars, FA-06 4d),
// `order.amended` (Artwechsel vor dem ersten Druck, ADR 0008), `order.changed_bon_requested` (geänderter Bon auf
// Wunsch, FA-06 4e) und auf jedes Ende einer Bestellung — storniert, geliefert, übergeben, nicht abgeholt (Rückzug
// wartender Aufträge, ADR 0009). Dazu kommt ein Takt, der alle fünf Sekunden nach unquittierten Bestellungen sieht. Was
// Handler und Takt tun, prüfen die Datenbank-Tests in `apps/api/test/printing-*.db.test.ts`.

const TENANT = '7e57e57e-0000-4000-8000-0000000002f9';

describe('printing module', () => {
  it('uses the module key printing', () => {
    expect(PRINTING_MODULE_KEY).toBe('printing');
  });

  it('registers at the event registry under its key, exactly once', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    expect(registry.modules().map((module) => module.key)).toEqual(['printing']);
  });

  it('listens to order.created, order.acknowledged, order.printed_unacknowledged, order.reprinted, order.amended, order.changed_bon_requested and every end of an order with one handler each, and to nothing else', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    const [printing] = registry.modules();
    expect(printing?.handlers.map((registered) => registered.type)).toEqual([
      'order.created',
      'order.acknowledged',
      'order.printed_unacknowledged',
      'order.reprinted',
      'order.amended',
      'order.changed_bon_requested',
      'order.cancelled',
      'order.delivered',
      'order.handed_over',
      'order.ended_unpaid',
    ]);
  });

  it('always has the timer print_timeout, every five seconds', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    expect(
      registry.timers().map((timer) => [timer.moduleKey, timer.name, timer.intervalMs]),
    ).toEqual([['printing', 'print_timeout', 5_000]]);
  });

  it('asks for its restaurants where it is told to, with the time of the pass', async () => {
    const asked: Date[] = [];
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, (ctx) =>
      registerPrintingModule(ctx, {
        listTenants: (now) => {
          asked.push(now);
          return Promise.resolve([TENANT]);
        },
      }),
    );
    const at = new Date('2026-10-06T10:02:00.000Z');

    const listed = await Promise.all(registry.timers().map((timer) => timer.listTenants(at)));

    expect(listed).toEqual([[TENANT]]);
    expect(asked).toEqual([at]);
  });
});
