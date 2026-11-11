import { createEventRegistry, type EventRegistry } from '@fluvo/core';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '@fluvo/module-printing';

// Die eine Stelle, die Fachmodule am Verteiler anmeldet (ADR 0056 Punkt 4, `apps/api` als
// Verdrahtungsstelle). Je Aufruf ein frisches Verzeichnis, damit zwei Apps nie Handler teilen.
export function createModuleRegistry(): EventRegistry {
  const registry = createEventRegistry();
  registry.module(PRINTING_MODULE_KEY, registerPrintingModule);
  return registry;
}
