import type { FastifyBaseLogger, FastifyPluginAsync } from 'fastify';
import { pingDatabase } from '@fluvo/db';
import type { HealthResponse } from '@fluvo/schemas';
import { DEFAULT_DATABASE_CHECK_TIMEOUT_MS, type ApiDeps } from '../deps.js';
import type { IpThrottle } from '../throttle.js';

// Erreichbarkeitspruefung des Tablets (ADR 0013): ohne Anmeldung, ohne Mandantendaten. Sie fragt die
// Datenbank mit einer Mini-Abfrage ohne Tabelle; antwortet die nicht oder nicht innerhalb des kurzen
// Zeitlimits, ist fluvo gestoert (503 `{ ok: false }`, `Retry-After`) — das Tablet stellt dann auf Papier
// um. Nach aussen gehen keine Details; geloggt wird nur der Name des Fehlers (Regel 8).
//
// Die Route ist oeffentlich. Damit viele Tablets (oder eine Flut) die Datenbank nicht mit Pings
// belasten, laeuft je Prozess hoechstens eine Pruefung; parallele Anfragen warten auf dasselbe Ergebnis,
// und das Ergebnis gilt eine Sekunde lang (Uhr hereingereicht). Haengt eine Pruefung ueber das Zeitlimit
// hinaus, startet keine weitere, bis sie zu Ende ist, hoechstens aber 30 Sekunden lang — bis dahin gilt
// fluvo als gestoert. So stapeln sich haengende Pings nicht im Pool, und ein Ping, der auf einer halb
// offenen Verbindung nie endet, haelt fluvo nicht bis zum Neustart auf „gestoert“.
//
// Dazu kommt eine grosszuegige Bremse je IP. Sie antwortet nicht mit 429, sondern mit dem zuletzt
// gemerkten Ergebnis, ohne neu zu pruefen: Teilen sich viele Tablets eine IP (NAT, Proxy), wuerde ein 429
// sonst einen echten Ausfall verdecken. Ohne gemerktes Ergebnis oder mit einem aelter als 15 Sekunden gilt
// gestoert — das Tablet bleibt auf Papier, statt einem veralteten „ok“ zu trauen. Die IP dient nur als Schluessel im Speicher des Prozesses und wird nie geloggt.

export interface HealthRoutesOptions {
  readonly deps: ApiDeps;
  readonly throttle: IpThrottle;
}

const OK: HealthResponse = { ok: true };
const UNAVAILABLE: HealthResponse = { ok: false };

// So lange gilt ein Ergebnis fuer weitere Anfragen.
const HEALTH_RESULT_TTL_MS = 1_000;
// So lange blockiert ein abgehaengter Ping neue Pruefungen hoechstens.
const ABANDONED_BLOCK_MS = 30_000;
// So alt darf das gemerkte Ergebnis fuer eine gebremste Anfrage hoechstens sein.
const LAST_KNOWN_MAX_AGE_MS = 15_000;
// Das Tablet prueft im Ausfall ohnehin im eigenen Takt; der Hinweis bremst fremde Abrufer.
const RETRY_AFTER_SECONDS = '10';
// Ein Zeitlimit ausserhalb dieses Bereichs ist ein Konfigurationsfehler; dann gilt der Standard.
const MIN_CHECK_TIMEOUT_MS = 1;
const MAX_CHECK_TIMEOUT_MS = 10_000;

const TIMEOUT = Symbol('timeout');

type Outcome = 'reachable' | 'unavailable';

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

// Geht die Uhr zurueck, gilt ein Zeitpunkt als abgelaufen (sonst bliebe er beliebig lange stehen).
function isWithin(t: number, since: number, spanMs: number): boolean {
  return t >= since && t - since < spanMs;
}

function checkTimeoutMs(configured: number | undefined): number {
  if (
    configured !== undefined &&
    Number.isInteger(configured) &&
    configured >= MIN_CHECK_TIMEOUT_MS &&
    configured <= MAX_CHECK_TIMEOUT_MS
  ) {
    return configured;
  }
  return DEFAULT_DATABASE_CHECK_TIMEOUT_MS;
}

export const healthRoutes: FastifyPluginAsync<HealthRoutesOptions> = async (app, opts) => {
  const check = opts.deps.checkDatabase ?? pingDatabase;
  const timeoutMs = checkTimeoutMs(opts.deps.databaseCheckTimeoutMs);
  const now = opts.deps.now;

  let inFlight: Promise<Outcome> | undefined;
  let remembered: { readonly outcome: Outcome; readonly at: number } | undefined;
  // Der zuletzt nach dem Zeitlimit verlassene Ping, solange er nicht zu Ende ist. Die Identitaet des
  // Merkers verhindert, dass das spaete Ende eines aelteren Pings die Sperre eines neueren aufhebt.
  let abandoned: { readonly at: number } | undefined;

  // Eine Pruefung mit Zeitlimit; wirft nie.
  async function probeOnce(log: FastifyBaseLogger): Promise<Outcome> {
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<typeof TIMEOUT>((resolve) => {
      // Der Zeitgeber soll das Ende des Prozesses nicht aufhalten.
      timer = setTimeout(() => resolve(TIMEOUT), timeoutMs).unref();
    });
    try {
      const running = check();
      const outcome = await Promise.race([running, timedOut]);
      if (outcome !== TIMEOUT) return 'reachable';
      const mark = { at: now().getTime() };
      abandoned = mark;
      // Das Ergebnis des verlassenen Pings interessiert nicht mehr, nur sein Ende.
      const release = (): void => {
        if (abandoned === mark) abandoned = undefined;
      };
      void running.then(release, release);
      log.warn({ event: 'health.database_unavailable', error_name: 'timeout' }, 'health');
      return 'unavailable';
    } catch (error) {
      log.warn({ event: 'health.database_unavailable', error_name: errorName(error) }, 'health');
      return 'unavailable';
    } finally {
      clearTimeout(timer);
    }
  }

  function isAbandonedBlocking(t: number): boolean {
    return abandoned !== undefined && isWithin(t, abandoned.at, ABANDONED_BLOCK_MS);
  }

  function probe(log: FastifyBaseLogger): Promise<Outcome> {
    const t = now().getTime();
    if (remembered !== undefined && isWithin(t, remembered.at, HEALTH_RESULT_TTL_MS)) {
      return Promise.resolve(remembered.outcome);
    }
    if (inFlight !== undefined) return inFlight;
    if (isAbandonedBlocking(t)) return Promise.resolve('unavailable');
    // `finally`: auch wenn die Pruefung unerwartet wirft, startet die naechste Anfrage neu, statt fuer immer
    // auf dasselbe gescheiterte Ergebnis zu warten. Das Log wirft dabei nicht: `log` ist `request.log` des
    // App-Loggers, und der schreibt bei gestoertem Log-Ziel eine Ersatzzeile.
    const running = probeOnce(log)
      .then((outcome) => {
        remembered = { outcome, at: now().getTime() };
        return outcome;
      })
      .finally(() => {
        inFlight = undefined;
      });
    inFlight = running;
    return running;
  }

  // Fuer eine gebremste Anfrage: nie eine neue Pruefung.
  function lastKnown(): Outcome {
    const t = now().getTime();
    if (isAbandonedBlocking(t)) return 'unavailable';
    if (remembered === undefined || !isWithin(t, remembered.at, LAST_KNOWN_MAX_AGE_MS)) {
      return 'unavailable';
    }
    return remembered.outcome;
  }

  app.get('/health', async (request, reply) => {
    const allowed = opts.throttle.hit(request.ip, now()).allowed;
    const outcome = allowed ? await probe(request.log) : lastKnown();
    if (outcome === 'reachable') return OK;
    return await reply.code(503).header('Retry-After', RETRY_AFTER_SECONDS).send(UNAVAILABLE);
  });
};
