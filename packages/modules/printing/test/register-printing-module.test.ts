import { createEventRegistry } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '../src/index.js';

// Geruest des Druck-Moduls (ADR 0056 Punkt 4): Es meldet sich mit seinem Entitlement-Schluessel am
// Verteiler an. `apps/api` ruft die Anmeldung; das Modul selbst kennt nur `ModuleContext` aus dem Kern.
// Es hoert auf `order.created` (Druckauftraege beim Anlegen) und `order.reprinted` (Nachdruck eines Exemplars, FA-06
// 4d); was die Handler anlegen, pruefen die Datenbank-Tests in `apps/api/test/printing-*.db.test.ts`.

describe('printing module', () => {
  it('uses the module key printing', () => {
    expect(PRINTING_MODULE_KEY).toBe('printing');
  });

  it('registers at the event registry under its key, exactly once', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    expect(registry.modules().map((module) => module.key)).toEqual(['printing']);
  });

  it('listens to order.created and order.reprinted with one handler each, and to nothing else', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    const [printing] = registry.modules();
    expect(printing?.handlers.map((registered) => registered.type)).toEqual([
      'order.created',
      'order.reprinted',
    ]);
  });
});
