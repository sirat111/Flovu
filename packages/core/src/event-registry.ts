import type { Tx } from '@fluvo/db';
import { ModuleKeySchema, type DispatchedEvent, type OrderEventType } from '@fluvo/schemas';

// Anmeldung der Modul-Handler beim Verteiler (ADR 0056 Punkt 4). `apps/api` meldet jedes Modul mit
// seinem Entitlement-Schluessel an; das Modul registriert in seinem `ModuleContext` Handler je
// Ereignisart oder fuer alle Arten ('*'). Der Handler bekommt die Transaktion des Tenants herein und
// verwaltet nie selbst Tenant-Kontext. Handler muessen idempotent sein: zugestellt wird mindestens einmal.

export type EventHandler = (tx: Tx, event: DispatchedEvent) => Promise<void>;

export type EventSelector = OrderEventType | '*';

// Takte der Module (ADR 0056 Punkt 5): fällige Arbeit je Restaurant, nicht ereignisgetrieben. Der Takt nennt die
// Restaurants mit fälliger Arbeit und bekommt je Restaurant einen an dieses gebundenen Zugang herein; das Modul setzt nie
// selbst Tenant-Kontext. Die Uhr kommt vom Durchlauf, je Restaurant zu dessen Start gelesen.

// Zugang zu genau einem Restaurant: jede Transaktion läuft unter `withTenant` dieses Restaurants.
export interface TenantScope {
  readonly tenantId: string;
  readonly transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
}

// Was ein Restaurant-Lauf an den Meldeweg geben will: nur ein Code und, wenn es eine Antwort gab, deren HTTP-Status.
export interface TimerNoticeInput {
  readonly code: string;
  readonly httpStatus?: number;
}

// Eine Logzeile eines Restaurant-Laufs, ohne Meldung: nur Stufe, Code und, wenn es eine Antwort gab, deren HTTP-Status;
// fasst sie mehrere gleiche Faelle zusammen, deren Zahl.
export interface TimerLogInput {
  readonly level: 'info' | 'warn';
  readonly code: string;
  readonly httpStatus?: number;
  readonly count?: number;
}

export interface TimerTenantResult {
  readonly notices?: readonly TimerNoticeInput[];
  // Läuft erst, wenn die Meldungen dieses Laufs an den Meldeweg übergeben sind, etwa um zu buchen, dass gemeldet wurde.
  // Scheitert es, gilt der Lauf des Restaurants als gescheitert; die Meldungen sind dann schon unterwegs.
  readonly afterNotices?: () => Promise<void>;
  readonly logs?: readonly TimerLogInput[];
  // Der Lauf dieses Takts endet für alle übrigen Restaurants (etwa weil der Anbieter drosselt).
  readonly stopPass?: boolean;
}

export interface ModuleTimer {
  readonly name: string;
  readonly intervalMs: number;
  // Restaurants mit fälliger Arbeit, in der Reihenfolge, in der sie drankommen.
  readonly listTenants: (now: Date) => Promise<readonly string[]>;
  readonly runTenant: (scope: TenantScope, now: Date) => Promise<TimerTenantResult>;
  // Läuft, wenn der Lauf eines Restaurants geworfen hat, auch beim Übergeben seiner Meldungen oder danach; mit dem
  // Zugang dieses Laufs und der Zeit, zu der er scheiterte. Etwa um das Restaurant zurückzuhalten, damit es die übrigen nicht verdrängt.
  readonly onRunFailed?: (scope: TenantScope, now: Date) => Promise<void>;
}

export interface ModuleContext {
  readonly events: {
    readonly on: (type: EventSelector, handler: EventHandler) => void;
  };
  readonly timers: {
    readonly every: (timer: ModuleTimer) => void;
  };
}

export interface RegisteredTimer extends ModuleTimer {
  readonly moduleKey: string;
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
  // Die Takte aller Module in Anmelde-Reihenfolge.
  readonly timers: () => readonly RegisteredTimer[];
}

// Name eines Takts: steht in Logzeilen und Meldungen, darum nur Kleinbuchstaben, Ziffern und Unterstrich.
const TIMER_NAME = /^[a-z][a-z0-9_]{0,31}$/;

function validTimer(timer: ModuleTimer): boolean {
  return (
    TIMER_NAME.test(timer.name) && Number.isSafeInteger(timer.intervalMs) && timer.intervalMs > 0
  );
}

export function createEventRegistry(): EventRegistry {
  const modules: RegisteredModule[] = [];
  const timers: RegisteredTimer[] = [];
  return {
    module(key, register) {
      // Ein ungueltiger Schluessel ist ein Programmierfehler der Verdrahtung: laut beim Start, statt
      // spaeter einen Fehlercode zu bilden, den die Datenbank ablehnt.
      if (!ModuleKeySchema.safeParse(key).success) {
        throw new Error('createEventRegistry: invalid module key');
      }
      const handlers: RegisteredHandler[] = [];
      // Erst nach vollständiger Anmeldung übernommen: Scheitert sie, bleibt von diesem Modul kein Takt.
      const own: RegisteredTimer[] = [];
      register({
        events: {
          on(type, handler) {
            handlers.push({ type, handler });
          },
        },
        timers: {
          every(timer) {
            // Wie beim Schlüssel: Ein ungültiger oder doppelter Takt ist ein Fehler der Verdrahtung.
            const taken = [...timers, ...own].some((t) => t.name === timer.name);
            if (!validTimer(timer) || taken) {
              throw new Error('createEventRegistry: invalid timer');
            }
            own.push({ ...timer, moduleKey: key });
          },
        },
      });
      modules.push({ key, handlers });
      timers.push(...own);
    },
    modules: () => [...modules],
    timers: () => [...timers],
  };
}
