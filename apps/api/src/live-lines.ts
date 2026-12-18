import type { TenantSignals } from '@fluvo/db';
import { LIVE_STREAM_BEAT_MS, LIVE_STREAM_EVENTS } from '@fluvo/schemas';
import type { Ticker } from './dispatch-loop.js';

// Verwaltung der offenen Leitungen der Live-Meldung (ADR 0076 Punkt 2 bis 4), ohne HTTP: wer eine bekommt, was sie sagt
// und wann sie endet. Eine offene Leitung heisst immer: Signale kommen an und die Sitzung galt bei der letzten Pruefung.
// Sonst schliesst sie, und das Tablet fragt wieder oefter von selbst. Ein Prozess, ein Zaehler: Bei einem zweiten
// Prozess zaehlt jeder fuer sich (wie die Drosseln).

// So oft wird die Sitzung einer offenen Leitung nachgeprueft; so lange wirkt ein Abmelden dort hoechstens nach.
export const LIVE_SESSION_CHECK_MS = 30_000;
// So lange wartet ein Browser, der selbst neu verbindet; gestreut, damit nach einem Neustart nicht alle Tablets im selben
// Augenblick kommen.
const RETRY_MS = 5_000;
const RETRY_SPREAD_MS = 10_000;

export interface LiveLineLimits {
  readonly perDevice: number;
  readonly perTenant: number;
  readonly total: number;
}

// Ein Tablet braucht eine; fuenf lassen Raum fuer weitere Tabs und eine abgerissene, die der Server noch nicht bemerkt
// hat. Dreissig tragen jedes Restaurant, fuenfhundert begrenzen Speicher und Sitzungspruefungen eines Prozesses.
export const DEFAULT_LIVE_LINE_LIMITS: LiveLineLimits = { perDevice: 5, perTenant: 30, total: 500 };

// Wohin eine Leitung schreibt.
export interface LineOutput {
  write(message: string): void;
  // Geschrieben, aber noch nicht an das Betriebssystem abgegeben.
  pendingBytes(): number;
  // Geordnet beenden bzw. sofort trennen.
  end(): void;
  destroy(): void;
}

export interface LineRequest {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly isSessionValid: () => Promise<boolean>;
  readonly output: LineOutput;
}

export type LineRefusal = 'unavailable' | 'device_limit' | 'tenant_limit' | 'total_limit';

export type OpenLineResult =
  // `close` darf beliebig oft gerufen werden.
  | { readonly ok: true; readonly close: () => void }
  | { readonly ok: false; readonly reason: LineRefusal };

export interface LiveLines {
  open(request: LineRequest): OpenLineResult;
  // Schliesst alle und nimmt keine mehr an.
  shutDown(): void;
}

export interface LiveLinesOptions {
  readonly signals: TenantSignals;
  readonly limits?: LiveLineLimits;
  readonly ticker?: Ticker;
  // Zufall zwischen 0 und 1.
  readonly random?: () => number;
}

// `tick` faengt jeden Fehler selbst ab und wird deshalb nicht weiter behandelt.
const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

// Ohne `data`-Zeile verwirft der Browser das Ereignis; ihr Inhalt sagt nichts.
function message(event: string): string {
  return `event: ${event}\ndata: 1\n\n`;
}

const RELOAD = message(LIVE_STREAM_EVENTS.reload);
const BEAT = message(LIVE_STREAM_EVENTS.beat);

type Place =
  | { readonly ok: true; readonly release: () => void }
  | { readonly ok: false; readonly reason: LineRefusal };

// Zaehlt offene Leitungen; ein Platz wird genau einmal frei.
function createPlaces(limits: LiveLineLimits) {
  const counts = new Map<string, number>();
  const countOf = (key: string): number => counts.get(key) ?? 0;
  const add = (key: string, by: 1 | -1): void => {
    const next = countOf(key) + by;
    if (next > 0) counts.set(key, next);
    else counts.delete(key);
  };
  return {
    take(tenantId: string, deviceId: string): Place {
      const device = `device:${tenantId}:${deviceId}`;
      const tenant = `tenant:${tenantId}`;
      const keys = [device, tenant, 'total'];
      if (countOf(device) >= limits.perDevice) return { ok: false, reason: 'device_limit' };
      if (countOf(tenant) >= limits.perTenant) return { ok: false, reason: 'tenant_limit' };
      if (countOf('total') >= limits.total) return { ok: false, reason: 'total_limit' };
      for (const key of keys) add(key, 1);
      let released = false;
      return {
        ok: true,
        release() {
          if (released) return;
          released = true;
          for (const key of keys) add(key, -1);
        },
      };
    },
  };
}

export function createLiveLines(options: LiveLinesOptions): LiveLines {
  const { signals } = options;
  const ticker = options.ticker ?? timerTicker;
  const random = options.random ?? Math.random;
  const places = createPlaces(options.limits ?? DEFAULT_LIVE_LINE_LIMITS);
  const openLines = new Set<() => void>();
  let shuttingDown = false;

  function open(request: LineRequest): OpenLineResult {
    if (shuttingDown) return { ok: false, reason: 'unavailable' };
    const { output } = request;
    const place = places.take(request.tenantId, request.deviceId);
    if (!place.ok) return place;
    const { release } = place;

    let closed = false;
    let unsubscribe: (() => void) | null = null;
    let cancelBeat: () => void = () => undefined;
    let cancelCheck: () => void = () => undefined;
    // Das letzte `reload` steht hinter keinem Herzschlag: Wartet noch etwas, dann auch dieses `reload`.
    let reloadIsLast = false;
    let stalled = false;

    function close(): void {
      if (closed) return;
      closed = true;
      openLines.delete(close);
      cancelBeat();
      cancelCheck();
      unsubscribe?.();
      release();
      // Wer nichts abnimmt, naehme auch das geordnete Ende nicht ab und hielte den Server beim Beenden auf.
      if (output.pendingBytes() > 0) output.destroy();
      else output.end();
    }

    // Was noch wartet, kommt nach dieser Aenderung an; ein zweites `reload` dahinter sagte nichts Neues.
    function reload(): void {
      if (reloadIsLast && output.pendingBytes() > 0) return;
      reloadIsLast = true;
      output.write(RELOAD);
    }

    async function beat(): Promise<void> {
      const pending = output.pendingBytes() > 0;
      if (pending && stalled) {
        close();
        return;
      }
      stalled = pending;
      reloadIsLast = false;
      output.write(BEAT);
      planBeat();
    }

    async function check(): Promise<void> {
      let valid = false;
      try {
        valid = await request.isSessionValid();
      } catch {
        // Ohne Antwort der Datenbank ist die Sitzung nicht belegt: schliessen. Das Tablet fragt dann selbst nach und
        // bekommt den Fehler dort, samt Protokoll.
      }
      if (closed) return;
      if (valid) planCheck();
      else close();
    }

    function planBeat(): void {
      cancelBeat = ticker.schedule(beat, LIVE_STREAM_BEAT_MS);
    }
    function planCheck(): void {
      cancelCheck = ticker.schedule(check, LIVE_SESSION_CHECK_MS);
    }

    // Erst hoeren, dann `ready`: Das Tablet fragt darauf den Stand ab, und danach geht keine Aenderung mehr verloren.
    unsubscribe = signals.subscribe(request.tenantId, { onSignal: reload, onLost: close });
    if (unsubscribe === null) {
      release();
      return { ok: false, reason: 'unavailable' };
    }
    openLines.add(close);
    const retryMs = Math.round(RETRY_MS + random() * RETRY_SPREAD_MS);
    output.write(`retry: ${retryMs}\n${message(LIVE_STREAM_EVENTS.ready)}`);
    planBeat();
    planCheck();
    return { ok: true, close };
  }

  return {
    open,
    shutDown() {
      shuttingDown = true;
      for (const close of [...openLines]) close();
    },
  };
}
