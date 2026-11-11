import type { Tx } from '@fluvo/db';
import { ModuleKeySchema, type DispatchedEvent, type OrderEventType } from '@fluvo/schemas';

// Anmeldung der Modul-Handler beim Verteiler (ADR 0056 Punkt 4). `apps/api` meldet jedes Modul mit
// seinem Entitlement-Schluessel an; das Modul registriert in seinem `ModuleContext` Handler je
// Ereignisart oder fuer alle Arten ('*'). Der Handler bekommt die Transaktion des Tenants herein und
// verwaltet nie selbst Tenant-Kontext. Handler muessen idempotent sein: zugestellt wird mindestens einmal.

export type EventHandler = (tx: Tx, event: DispatchedEvent) => Promise<void>;

export type EventSelector = OrderEventType | '*';

export interface ModuleContext {
  readonly events: {
    readonly on: (type: EventSelector, handler: EventHandler) => void;
  };
}

export interface RegisteredHandler {
  readonly type: EventSelector;
  readonly handler: EventHandler;
}

export interface RegisteredModule {
  readonly key: string;
  readonly handlers: readonly RegisteredHandler[];
}

export interface EventRegistry {
  readonly module: (key: string, register: (ctx: ModuleContext) => void) => void;
  // Die angemeldeten Module in Anmelde-Reihenfolge; so laufen auch ihre Handler.
  readonly modules: () => readonly RegisteredModule[];
}

export function createEventRegistry(): EventRegistry {
  const modules: RegisteredModule[] = [];
  return {
    module(key, register) {
      // Ein ungueltiger Schluessel ist ein Programmierfehler der Verdrahtung: laut beim Start, statt
      // spaeter einen Fehlercode zu bilden, den die Datenbank ablehnt.
      if (!ModuleKeySchema.safeParse(key).success) {
        throw new Error('createEventRegistry: invalid module key');
      }
      const handlers: RegisteredHandler[] = [];
      register({
        events: {
          on(type, handler) {
            handlers.push({ type, handler });
          },
        },
      });
      modules.push({ key, handlers });
    },
    modules: () => [...modules],
  };
}
