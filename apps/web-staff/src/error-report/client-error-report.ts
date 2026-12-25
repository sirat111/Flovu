import {
  APP_ROUTE,
  CLIENT_API_ROUTES,
  CLIENT_ERROR_TYPES,
  MAX_CLIENT_REPORT_COUNT,
  MAX_CLIENT_REPORTS_PER_REQUEST,
  UNMATCHED_ROUTE,
  type ClientErrorKind,
  type ClientErrorReport,
  type ClientErrorRoute,
  type ClientErrorType,
} from '@fluvo/schemas';

// Die eine Stelle der Tablet-App, an der Fehler gemeldet werden (ADR 0060 Abschnitt 4, Q76). Gemeldet werden
// nur Werte aus festen Listen: Fehlerart, Fehlertyp, Routen-Muster, Fassung, eine Bestell-ID als UUID. Nie
// ein Fehlerobjekt, eine Meldung, ein Stack oder eine Adresse. Gleiche Fehler werden kurz zusammengezaehlt
// und gemeinsam geschickt; das Geraet begrenzt sich selbst hart. Die Meldung laeuft am Transport-Signal
// vorbei und loest bei eigenem Scheitern keine neue Meldung aus. Ohne Netz wird verworfen, nichts gespeichert
// (ADR 0013: im Ausfall gilt Papier, den Ausfall selbst meldet der Waechter).

export const CLIENT_ERROR_ENDPOINT = '/api/client-errors';

export interface ClientErrorDetail {
  readonly error?: unknown;
  readonly route?: ClientErrorRoute;
  readonly orderId?: string;
}

export interface ClientErrorReporter {
  report(kind: ClientErrorKind, detail?: ClientErrorDetail): void;
}

export interface ClientReportLimits {
  // So lange werden gleiche Fehler zusammengezaehlt, bevor sie gemeinsam hinausgehen.
  readonly aggregateMs: number;
  // Hoechstens so viele Meldungen je Fenster verlassen das Geraet.
  readonly maxPerWindow: number;
  readonly windowMs: number;
  readonly timeoutMs: number;
}

export const DEFAULT_CLIENT_REPORT_LIMITS: ClientReportLimits = {
  aggregateMs: 10_000,
  maxPerWindow: 20,
  windowMs: 10 * 60_000,
  timeoutMs: 5_000,
};

export interface ClientErrorReporterOptions {
  readonly fetchImpl: typeof fetch;
  readonly version: string;
  readonly now: () => number;
  readonly schedule: (callback: () => void, delayMs: number) => void;
  readonly isOnline: () => boolean;
  readonly limits?: Partial<ClientReportLimits>;
}

const ERROR_TYPES: ReadonlySet<string> = new Set(CLIENT_ERROR_TYPES);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RETRY_AFTER_SECONDS = 3_600;

// Fehlertyp aus der festen Liste; alles andere ist `other`. Gelesen wird nur der Name, nie die Meldung.
export function clientErrorTypeOf(error: unknown): ClientErrorType {
  try {
    if (typeof error !== 'object' || error === null) return 'other';
    const name: unknown = Reflect.get(error, 'name');
    if (typeof name !== 'string' || !ERROR_TYPES.has(name)) return 'other';
    return CLIENT_ERROR_TYPES.find((type) => type === name) ?? 'other';
  } catch {
    // Ein werfender Getter verraet nichts ueber den Fehler.
    return 'other';
  }
}

interface RoutePattern {
  readonly route: (typeof CLIENT_API_ROUTES)[number];
  readonly segments: readonly string[];
  readonly fixed: number;
}

const PATTERNS: readonly RoutePattern[] = CLIENT_API_ROUTES.map((route) => {
  const segments = route.split('/').filter((s) => s !== '');
  return {
    route,
    segments,
    fixed: segments.filter((s) => !s.startsWith(':')).length,
  };
});

function pathOf(url: string): string {
  try {
    return new URL(url, 'http://fluvo.invalid').pathname;
  } catch {
    return '';
  }
}

// Routen-Muster einer API-Adresse aus der festen Liste; sonst `unmatched`. Feste Segmente haben Vorrang vor
// Platzhaltern (`/api/orders/preview` vor `/api/orders/:id`).
export function clientRouteOf(url: string): ClientErrorRoute {
  if (url === '') return UNMATCHED_ROUTE;
  // Ein leeres Segment (`//`) passt auf kein Muster, auch nicht auf einen Platzhalter.
  const segments = pathOf(url).split('/').slice(1);
  if (segments.length === 0 || segments.includes('')) return UNMATCHED_ROUTE;
  let best: RoutePattern | undefined;
  for (const pattern of PATTERNS) {
    if (pattern.segments.length !== segments.length) continue;
    const matches = pattern.segments.every(
      (part, i) => part.startsWith(':') || part === segments[i],
    );
    if (matches && (best === undefined || pattern.fixed > best.fixed)) best = pattern;
  }
  return best === undefined ? UNMATCHED_ROUTE : best.route;
}

// Im Betreiber-Zugriff (ADR 0075) weist der Server jede Meldung ab (403). Erkennt die App eine Sitzung des Betreibers,
// auch ohne Merker-Cookie beim Start, hält sie den Meldeweg an: Nichts wird angenommen, und schon Gesammeltes geht
// nicht mehr hinaus, statt still abgewiesen zu werden.
let withheld = false;

export function withholdClientErrorReports(on: boolean): void {
  withheld = on;
}

interface Pending {
  readonly kind: ClientErrorKind;
  readonly errorType: ClientErrorType;
  readonly route: ClientErrorRoute;
  readonly orderId: string | undefined;
  count: number;
}

export function createClientErrorReporter(
  options: ClientErrorReporterOptions,
): ClientErrorReporter & { flush(): Promise<void> } {
  const limits = { ...DEFAULT_CLIENT_REPORT_LIMITS, ...options.limits };
  const pending = new Map<string, Pending>();
  let scheduled = false;
  let windowEndsAt = 0;
  let sentInWindow = 0;
  let mutedUntil = 0;

  // Harte Grenze je Fenster: was darueber liegt, wird verworfen.
  function admit(t: number): boolean {
    if (t >= windowEndsAt) {
      windowEndsAt = t + limits.windowMs;
      sentInWindow = 0;
    }
    if (sentInWindow >= limits.maxPerWindow) return false;
    sentInWindow += 1;
    return true;
  }

  async function post(reports: readonly ClientErrorReport[]): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
    try {
      // Direkt `fetch`, nicht `timedRequest`: Das Melden darf dem Verbindungszustand nichts melden.
      const res = await options.fetchImpl(CLIENT_ERROR_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reports }),
        credentials: 'same-origin',
        // Beim Verlassen der Seite geht der Rest noch hinaus (main.tsx).
        keepalive: true,
        signal: controller.signal,
      });
      if (res.status === 429) {
        const raw = res.headers.get('retry-after') ?? '';
        const seconds = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : 60;
        mutedUntil = options.now() + Math.min(seconds, MAX_RETRY_AFTER_SECONDS) * 1000;
      }
    } catch {
      // Ohne Netz oder bei Zeitlimit wird verworfen; ein eigener Fehler loest nie eine neue Meldung aus.
    } finally {
      clearTimeout(timer);
    }
  }

  async function flush(): Promise<void> {
    scheduled = false;
    const items = [...pending.values()];
    pending.clear();
    const t = options.now();
    if (items.length === 0 || withheld || t < mutedUntil || !options.isOnline()) return;
    const reports: ClientErrorReport[] = [];
    for (const item of items) {
      if (!admit(t)) break;
      reports.push({
        kind: item.kind,
        error_type: item.errorType,
        route: item.route,
        version: options.version,
        count: Math.min(item.count, MAX_CLIENT_REPORT_COUNT),
        ...(item.orderId === undefined ? {} : { order_id: item.orderId }),
      });
    }
    for (let i = 0; i < reports.length; i += MAX_CLIENT_REPORTS_PER_REQUEST) {
      await post(reports.slice(i, i + MAX_CLIENT_REPORTS_PER_REQUEST));
    }
  }

  return {
    report(kind, detail = {}) {
      try {
        if (withheld || !options.isOnline() || options.now() < mutedUntil) return;
        const errorType = clientErrorTypeOf(detail.error);
        const route = detail.route ?? APP_ROUTE;
        const orderId =
          detail.orderId !== undefined && UUID.test(detail.orderId) ? detail.orderId : undefined;
        const key = [kind, errorType, route].join('\u0000');
        const existing = pending.get(key);
        if (existing !== undefined) {
          existing.count += 1;
        } else {
          pending.set(key, { kind, errorType, route, orderId, count: 1 });
        }
        if (!scheduled) {
          scheduled = true;
          options.schedule(() => {
            void flush();
          }, limits.aggregateMs);
        }
      } catch {
        // Das Melden darf die App nie stoeren.
      }
    },
    flush,
  };
}

let installed: ClientErrorReporter | null = null;

// Einhaengen beim Start (main.tsx); ohne Einhaengen geschieht nichts (Komponententests).
export function installClientErrorReporter(reporter: ClientErrorReporter | null): void {
  installed = reporter;
}

// Melden von ueberall in der App. Wirft nie.
export function reportClientError(kind: ClientErrorKind, detail?: ClientErrorDetail): void {
  try {
    if (!withheld) installed?.report(kind, detail);
  } catch {
    // Das Melden darf die App nie stoeren.
  }
}
