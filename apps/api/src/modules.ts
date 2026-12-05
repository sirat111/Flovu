import { createEventRegistry, type EventRegistry } from '@fluvo/core';
import { PRINTING_MODULE_KEY, registerPrintingModule } from '@fluvo/module-printing';
import {
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceModuleOptions,
} from '@fluvo/module-voice';

export interface ModuleRegistryOptions {
  // Einstellungen des Moduls `voice`; ohne `sync` gibt es keinen Abgleich-Takt.
  readonly voice?: VoiceModuleOptions;
}

// Die eine Stelle, die Fachmodule am Verteiler anmeldet (ADR 0056 Punkt 4, `apps/api` als
// Verdrahtungsstelle). Je Aufruf ein frisches Verzeichnis, damit zwei Apps nie Handler teilen.
export function createModuleRegistry(options: ModuleRegistryOptions = {}): EventRegistry {
  const registry = createEventRegistry();
  registry.module(PRINTING_MODULE_KEY, registerPrintingModule);
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, options.voice ?? {});
  });
  return registry;
}
