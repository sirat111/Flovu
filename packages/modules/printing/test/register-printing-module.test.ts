import { createEventRegistry } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '../src/index.js';

// Geruest des Druck-Moduls (ADR 0056 Punkt 4): Es meldet sich mit seinem Entitlement-Schluessel am
// Verteiler an. `apps/api` ruft die Anmeldung; das Modul selbst kennt nur `ModuleContext` aus dem Kern.
// Handler kommen erst mit dem Druckauftrag dazu, deshalb prueft dieser Test nur Schluessel und Anmeldung.

describe('printing module', () => {
  it('uses the module key printing', () => {
    expect(PRINTING_MODULE_KEY).toBe('printing');
  });

  it('registers at the event registry under its key, exactly once', () => {
    const registry = createEventRegistry();
    registry.module(PRINTING_MODULE_KEY, registerPrintingModule);

    expect(registry.modules().map((module) => module.key)).toEqual(['printing']);
  });
});
