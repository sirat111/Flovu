import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Socket } from 'node:net';
import { Client } from 'pg';
import { z } from 'zod';
import { poolOptions, safeErrorParts } from './pool-core.js';
import { resolvePoolConfig } from './pool.js';
import { TENANT_CHANGED_CHANNEL } from './tenant-changed.js';

// Die eine lauschende Verbindung des Prozesses fuer die Live-Meldung (ADR 0076 Punkt 3): angemeldet als `fluvo_app`,
// ausserhalb des Pools, weil LISTEN an seiner Verbindung haengt. Sie liest keine Tabelle und setzt keinen Tenant.
//
// NOTIFY umgeht RLS, hier kommen die Signale aller Restaurants an. Die Trennung haengt allein an der Verteilung: Ein
// Abonnent hoert nur, was genau seine Kennung traegt; eine unlesbare Nutzlast hoert niemand.
//
// Ein Abo gibt es nur, solange die Verbindung steht. Reisst sie ab, enden alle Abos mit `onLost`: Wer noch eines hat,
// verpasst nichts. Danach verbindet sie selbst neu.

const RECONNECT_FIRST_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
// Eine halb offene Verbindung meldet sich nie von selbst; nur eine ausbleibende Antwort verraet sie.
const PROBE_INTERVAL_MS = 15_000;
const PROBE_TIMEOUT_MS = 5_000;
// So lange darf das geordnete Abmelden beim Beenden dauern.
const GOODBYE_TIMEOUT_MS = 1_000;

// Nur feste Arten, Fehlerklasse und Code, nie eine Meldung: Sie kann Rolle, Rechnername oder Nutzlast tragen.
export type TenantSignalNotice =
  | { readonly kind: 'connected' }
  // Einmal je Ausfall, nicht je Versuch.
  | { readonly kind: 'lost'; readonly errorName: string; readonly errorCode?: string }
  | { readonly kind: 'payload_unreadable' }
  | { readonly kind: 'subscriber_failed' };

export interface TenantSignalSubscriber {
  onSignal(): void;
  // Die Verbindung ist weg, das Abo damit beendet; danach kommt nichts mehr.
  onLost(): void;
}

export interface TenantSignals {
  // Kehrt sofort zurueck; ob und wann die Verbindung steht, sagt `onNotice`.
  start(): void;
  stop(): Promise<void>;
  // Gibt die Abbestellung zurueck, oder `null`, solange die Verbindung nicht steht.
  subscribe(tenantId: string, subscriber: TenantSignalSubscriber): (() => void) | null;
  isUp(): boolean;
}

// Plant einen Rueckruf und gibt zurueck, wie er sich abbestellen laesst.
export type Schedule = (run: () => void, delayMs: number) => () => void;

export interface TenantSignalsOptions {
  readonly onNotice: (notice: TenantSignalNotice) => void;
  readonly schedule?: Schedule;
}

const timerSchedule: Schedule = (run, delayMs) => {
  const handle = setTimeout(run, delayMs);
  return () => clearTimeout(handle);
};

// Wie `withTenant` prueft; verglichen wird klein geschrieben, denn dort darf die Kennung gross geschrieben sein.
const TenantIdSchema = z.uuid().toLowerCase();

interface Link {
  readonly client: Client;
  // Selbst angelegt, um die Leitung hart trennen zu koennen: `end` wartet auf eine Gegenseite, die schweigen kann.
  readonly socket: Socket;
}

function openLink(config: ReturnType<typeof poolOptions>): Link {
  const socket = new Socket();
  return { socket, client: new Client({ ...config, stream: () => socket }) };
}

// drizzle legt den Fehler des Treibers in `cause`; dort stehen Klasse und Code.
function lostNotice(error: unknown): TenantSignalNotice {
  const driverError = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const { name, code } = safeErrorParts(driverError);
  return { kind: 'lost', errorName: name, ...(code === undefined ? {} : { errorCode: code }) };
}

export function createTenantSignals(options: TenantSignalsOptions): TenantSignals {
  const schedule = options.schedule ?? timerSchedule;
  const config = poolOptions(resolvePoolConfig(process.env));
  const subscribers = new Map<string, Set<TenantSignalSubscriber>>();

  let started = false;
  let stopping: Promise<void> | undefined;
  let current: Link | undefined;
  let up = false;
  // Fehlschlaege seit der letzten beantworteten Pruefabfrage: Eine Verbindung, die gleich wieder abreisst, zaehlt mit.
  let failures = 0;
  let outageReported = false;
  // Je Zeitpunkt ist nur eines geplant: naechster Versuch, naechste Pruefung oder deren Zeitlimit.
  let cancelPlanned: (() => void) | undefined;

  function plan(run: () => void, delayMs: number): void {
    cancelPlanned?.();
    cancelPlanned = schedule(() => {
      cancelPlanned = undefined;
      run();
    }, delayMs);
  }

  function notify(notice: TenantSignalNotice): void {
    try {
      options.onNotice(notice);
    } catch {
      // Ein Meldeweg, der wirft, haelt weder Verteilung noch Neuverbindung auf; ein anderes Ziel gibt es hier nicht.
    }
  }

  function tell(targets: Iterable<TenantSignalSubscriber>, call: 'onSignal' | 'onLost'): void {
    // Kopie: Ein Abonnent darf sich im Rueckruf abmelden.
    for (const subscriber of [...targets]) {
      try {
        subscriber[call]();
      } catch {
        notify({ kind: 'subscriber_failed' });
      }
    }
  }

  function deliver(payload: string | undefined): void {
    const tenantId = TenantIdSchema.safeParse(payload);
    if (!tenantId.success) {
      notify({ kind: 'payload_unreadable' });
      return;
    }
    tell(subscribers.get(tenantId.data) ?? [], 'onSignal');
  }

  // Trennt die Verbindung von allem und beendet die Abos. `false`, wenn sie schon nicht mehr die aktuelle ist.
  function detach(link: Link): boolean {
    if (current !== link) return false;
    current = undefined;
    up = false;
    cancelPlanned?.();
    cancelPlanned = undefined;
    const ended = [...subscribers.values()].flatMap((set) => [...set]);
    subscribers.clear();
    tell(ended, 'onLost');
    return true;
  }

  function lose(link: Link, error: unknown): void {
    if (!detach(link)) return;
    link.socket.destroy();
    if (!outageReported) {
      outageReported = true;
      notify(lostNotice(error));
    }
    if (stopping !== undefined) return;
    plan(() => void connect(), Math.min(RECONNECT_FIRST_MS * 2 ** failures, RECONNECT_MAX_MS));
    failures += 1;
  }

  // Faengt jeden Fehler selbst ab.
  async function connect(): Promise<void> {
    const link = openLink(config);
    current = link;
    // Auch nach dem Verlust bleibt ein Zuhoerer: Ohne ihn beendete ein spaeter Fehler den Prozess.
    link.client.on('error', (error: unknown) => lose(link, error));
    link.client.on('end', () => lose(link, undefined));
    link.client.on('notification', (message) => {
      if (current === link && message.channel === TENANT_CHANGED_CHANNEL) deliver(message.payload);
    });
    try {
      await link.client.connect();
      await drizzle(link.client).execute(sql`listen ${sql.identifier(TENANT_CHANGED_CHANNEL)}`);
    } catch (error) {
      lose(link, error);
      return;
    }
    if (current !== link) return;
    up = true;
    outageReported = false;
    planProbe(link);
    notify({ kind: 'connected' });
  }

  function planProbe(link: Link): void {
    plan(() => void probe(link), PROBE_INTERVAL_MS);
  }

  async function probe(link: Link): Promise<void> {
    plan(() => lose(link, undefined), PROBE_TIMEOUT_MS);
    try {
      await drizzle(link.client).execute(sql`select 1`);
    } catch (error) {
      lose(link, error);
      return;
    }
    if (current !== link) return;
    failures = 0;
    planProbe(link);
  }

  async function shutDown(): Promise<void> {
    cancelPlanned?.();
    cancelPlanned = undefined;
    const link = current;
    if (link === undefined) return;
    const wasUp = up;
    detach(link);
    if (wasUp) {
      const cancel = schedule(() => link.socket.destroy(), GOODBYE_TIMEOUT_MS);
      await link.client.end();
      cancel();
    }
    link.socket.destroy();
  }

  return {
    start() {
      if (started || stopping !== undefined) return;
      started = true;
      void connect();
    },
    stop() {
      stopping ??= shutDown();
      return stopping;
    },
    subscribe(tenantId, subscriber) {
      if (!up) return null;
      const id = TenantIdSchema.parse(tenantId);
      const set = subscribers.get(id) ?? new Set();
      subscribers.set(id, set);
      // Eigene Huelle je Abo: Derselbe Abonnent darf zweimal hoeren und sich einzeln abmelden.
      const entry: TenantSignalSubscriber = {
        onSignal: () => subscriber.onSignal(),
        onLost: () => subscriber.onLost(),
      };
      set.add(entry);
      return () => {
        set.delete(entry);
        if (set.size === 0 && subscribers.get(id) === set) subscribers.delete(id);
      };
    },
    isUp: () => up,
  };
}
