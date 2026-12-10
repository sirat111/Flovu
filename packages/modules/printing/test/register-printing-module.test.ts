import { createEventRegistry } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '../src/index.js';

// Geruest des Druck-Moduls (ADR 0056 Punkt 4): Es meldet sich mit seinem Entitlement-Schluessel am
// Verteiler an. `apps/api` ruft die Anmeldung; das Modul selbst kennt nur `ModuleContext` aus dem Kern.
// Es hört auf `order.created` (Druckaufträge beim Anlegen), `order.acknowledged` (Druckaufträge einer nicht quittiert
// angelegten Bestellung, sobald sie quittiert ist, ADR 0010), `order.reprinted` (Nachdruck eines Exemplars, FA-06 4d),
// `order.amended` (Artwechsel vor dem ersten Druck, ADR 0008), `order.changed_bon_requested` (geänderter Bon auf
// Wunsch, FA-06 4e) und `order.cancelled` (Rückzug wartender Aufträge, ADR 0009); was die Handler tun, prüfen die Datenbank-Tests in
// `apps/api/test/printing-*.db.test.ts`.

describe('printing module', () => {
  it('uses the module key printing', () => {
    expect(PRINTING_MODULE_KEY).toBe('printing');
  });

  it('registers at the event registry under its key, exactly once', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    expect(registry.modules().map((module) => module.key)).toEqual(['printing']);
  });

  it('listens to order.created, order.acknowledged, order.reprinted, order.amended, order.changed_bon_requested and order.cancelled with one handler each, and to nothing else', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    const [printing] = registry.modules();
    expect(printing?.handlers.map((registered) => registered.type)).toEqual([
      'order.created',
      'order.acknowledged',
      'order.reprinted',
      'order.amended',
      'order.changed_bon_requested',
      'order.cancelled',
    ]);
  });
});
