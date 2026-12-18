import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

// CORS von Hand und eng: kein `*` und keine Spiegelung beliebiger Origins, weil Cookies mitgehen.
// Standard ist eine leere Allowlist, denn die Staff-PWA laeuft same-origin. Fremde Herkuenfte bekommen
// keine CORS-Header, der Browser blockt dann.

export interface SecurityHeadersOptions {
  readonly allowedOrigins: ReadonlySet<string>;
  // Anfrage an den Betreiber-Namen (ADR 0071 Punkt 1): dort kein CORS, statt der nachsichtigen Herkunftspruefung die
  // strenge der Betreiber-Wege, dazu eigene Kopfzeilen. Ohne Angabe gibt es keinen Betreiber-Namen.
  readonly isOperatorRequest?: (request: FastifyRequest) => boolean;
  // Der eine Weg, der eine aendernde Anfrage von einem anderen Namen annimmt: das Einloesen des Tickets, mit dem der
  // Betreiber in den Betrieb eines Restaurants geht (ADR 0075 Punkt 1). Ohne Angabe gibt es keine Ausnahme.
  readonly crossOriginEntry?: CrossOriginEntry;
  // Die eine Herkunft, an die eine Seite des Betreiber-Namens ausser an sich selbst ein Formular schicken darf: die
  // Restaurant-App, die das Ticket einloest. Ohne Angabe keine.
  readonly operatorFormTarget?: string;
}

export interface CrossOriginEntry {
  // Ganzer Pfad des Wegs, woertlich verglichen.
  readonly path: string;
  // Die eine erlaubte Herkunft als ganzer Wert (Schema, Name, Port).
  readonly origin: string;
  // Gerufen, wenn die Herkunftspruefung eine Anfrage an diesen Weg abweist: Der Weg selbst sieht sie dann nie und
  // koennte sie nicht protokollieren.
  readonly onRefused?: (request: FastifyRequest) => void;
  // Seite der App, auf die eine abgewiesene Navigation des Browsers an diesen Weg weitergeleitet wird, statt ihm die
  // nackte Antwort zu zeigen. Ohne Angabe antwortet die Pruefung wie ueberall.
  readonly refusedPage?: string;
}

// Zusaetzliche Kopfzeilen auf dem Betreiber-Namen: Kein fremdes Fenster behaelt einen Griff auf die Seite, keine
// fremde Seite bettet ihre Antworten ein, und Suchmaschinen nehmen den Namen nicht auf.
const OPERATOR_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex',
} as const;

export function corsOriginsFromEnv(value: string | undefined): ReadonlySet<string> {
  if (value === undefined) return new Set();
  return new Set(
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );
}

// Nur eigene Quellen (ADR 0035 Punkt 6). Die App hat kein Inline-Skript und keinen Inline-Stil
// (vite-plugin-pwa mit `injectRegister: false`, ADR 0034); `data:` nur fuer Bilder.
function contentSecurityPolicy(installable: "'self'" | "'none'", formTarget?: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `manifest-src ${installable}`,
    `worker-src ${installable}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    formTarget === undefined ? "form-action 'self'" : `form-action 'self' ${formTarget}`,
  ].join('; ');
}

export const CONTENT_SECURITY_POLICY = contentSecurityPolicy("'self'");

// Die Betreiber-App ist keine installierbare App (ADR 0071 Punkt 1): ohne Service Worker und ohne Manifest, damit
// nichts von ihr den Browser ueberdauert.
export const OPERATOR_CONTENT_SECURITY_POLICY = contentSecurityPolicy("'none'");

// Zustandsaendernde Methoden; GET/HEAD/OPTIONS bleiben von der Herkunftspruefung ausgenommen (ADR 0037 D4).
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Ein Header kommt als string | string[] | undefined; fuer die Pruefung zaehlt der erste Wert.
function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// Positives Fremdherkunfts-Signal (ADR 0037 D4): nur dann 403. `Sec-Fetch-Site: cross-site` ist ein
// Bonus-Signal; die eigentliche Pruefung stuetzt sich auf `Origin` gegen die eigene Herkunft (Host-
// Abgleich; das Schema ist hinter TLS-Terminierung nicht verlaesslich bekannt) oder eine erlaubte
// CORS-Herkunft. Fehlt `Origin`/`Sec-Fetch-Site` ganz, ist es KEIN Fremdsignal (Bootstrap/Seed/Webview).
function hasForeignOriginSignal(
  headers: {
    readonly origin: string | undefined;
    readonly host: string | undefined;
    readonly secFetchSite: string | undefined;
  },
  allowedOrigins: ReadonlySet<string>,
): boolean {
  if (headers.secFetchSite === 'cross-site') return true;
  const origin = headers.origin;
  if (origin === undefined) return false;
  if (allowedOrigins.has(origin)) return false;
  try {
    if (headers.host !== undefined && new URL(origin).host === headers.host) return false;
  } catch {
    // Ein unparsebarer Origin ist ein Fremdsignal, kein stiller Durchlass.
    return true;
  }
  return true;
}

// Strengere Pruefung fuer einen Leseweg, der schon durch das Oeffnen etwas belegt (offene Leitung der Live-Meldung,
// ADR 0076 Punkt 4): Nennt der Browser die Beziehung, gilt nur dieselbe Herkunft; sonst dieselbe `Origin`-Regel wie bei
// schreibenden Anfragen. Ohne beide Kopfzeilen ist es kein Fremdsignal: Im selben Ursprung schickt er bei GET kein `Origin`.
export function isForeignReader(
  request: FastifyRequest,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const secFetchSite = firstHeader(request.headers['sec-fetch-site']);
  if (secFetchSite !== undefined && secFetchSite !== 'same-origin') return true;
  return hasForeignOriginSignal(
    {
      origin: firstHeader(request.headers.origin),
      host: firstHeader(request.headers.host),
      secFetchSite,
    },
    allowedOrigins,
  );
}

// Navigation des obersten Fensters nach Fetch Metadata, etwa ein Formular, das der Browser selbst abschickt: Nur dann
// sieht ein Mensch die Antwort als Seite. Ein Abruf aus einer Seite oder ein Rahmen ist keine; fehlt eine der beiden
// Kopfzeilen, gilt die Anfrage ebenfalls nicht als Navigation.
export function isDocumentNavigation(request: FastifyRequest): boolean {
  return (
    firstHeader(request.headers['sec-fetch-mode']) === 'navigate' &&
    firstHeader(request.headers['sec-fetch-dest']) === 'document'
  );
}

function isEntryPath(request: FastifyRequest, entry: CrossOriginEntry): boolean {
  return request.method === 'POST' && request.url.split('?', 1)[0] === entry.path;
}

// Ausnahme von der Herkunftspruefung, so eng wie moeglich: nur POST, nur genau dieser Pfad in woertlicher Schreibweise
// (eine anders kodierte faellt unter die allgemeine Pruefung) und nur mit genau dieser Herkunft. Auch
// `Sec-Fetch-Site: cross-site` haelt sie dann nicht auf: Lokal sind die beiden Namen fuer den Browser zwei Sites. Eine
// Anfrage ohne `Origin` ist keine Ausnahme; sie weist der Weg selbst ab.
function isCrossOriginEntry(request: FastifyRequest, entry: CrossOriginEntry | undefined): boolean {
  return (
    entry !== undefined &&
    isEntryPath(request, entry) &&
    firstHeader(request.headers.origin) === entry.origin
  );
}

const ALLOWED_METHODS = 'POST, GET, OPTIONS';
// Nur Content-Type: der Betreiber-Schluessel wird Server-zu-Server gesendet, nie aus dem Browser —
// also kein Grund, X-Operator-Key fuer Browser-Herkuenfte freizugeben.
const ALLOWED_HEADERS = 'Content-Type';

export const securityHeadersPlugin: FastifyPluginAsync<SecurityHeadersOptions> = async (
  app,
  opts,
) => {
  const isOperator = (request: FastifyRequest): boolean =>
    opts.isOperatorRequest?.(request) === true;

  // Darf die Betreiber-Seite ein Formular an die Restaurant-App schicken, nennt sie ihre Herkunft: Unter `no-referrer`
  // schickte der Browser dabei `Origin: null`, und der Einloese-Weg wiese es ab. `strict-origin` gibt nur Schema, Name
  // und Port weiter, nie den Pfad der Seite.
  const formTarget = opts.operatorFormTarget;
  const operatorPolicy =
    formTarget === undefined
      ? OPERATOR_CONTENT_SECURITY_POLICY
      : contentSecurityPolicy("'none'", formTarget);

  // CORS-Entscheidung frueh, damit ein Preflight ohne Route nicht in den 404 laeuft. `FLOVU_CORS_ORIGINS` gilt auf dem
  // Betreiber-Namen nie.
  app.addHook('onRequest', async (request, reply) => {
    if (isOperator(request)) return;
    const origin = request.headers.origin;
    if (origin === undefined || !opts.allowedOrigins.has(origin)) return;
    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Access-Control-Allow-Credentials', 'true');
    reply.header('Vary', 'Origin');
    if (request.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
      reply.header('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      await reply.code(204).send();
    }
  });

  // Herkunftspruefung als Tiefenstaffelung ueber SameSite=Strict (ADR 0037 D4): zustandsaendernde
  // Anfragen werden mit 403 abgelehnt, sobald ein positives Fremdherkunfts-Signal vorliegt — vor jeder
  // Verarbeitung. Fehlendes Signal laesst durch (Server-zu-Server-Bootstrap/Seed senden keinen Origin).
  app.addHook('onRequest', async (request, reply) => {
    if (!STATE_CHANGING_METHODS.has(request.method) || isOperator(request)) return;
    if (isCrossOriginEntry(request, opts.crossOriginEntry)) return;
    const foreign = hasForeignOriginSignal(
      {
        origin: firstHeader(request.headers.origin),
        host: firstHeader(request.headers.host),
        secFetchSite: firstHeader(request.headers['sec-fetch-site']),
      },
      opts.allowedOrigins,
    );
    if (foreign) {
      const entry = opts.crossOriginEntry;
      if (entry !== undefined && isEntryPath(request, entry)) {
        entry.onRefused?.(request);
        // Dieselbe Abweisung, nur als Seite fuer den Menschen vor dem Browser; die Anfrage erreicht den Weg nie.
        if (entry.refusedPage !== undefined && isDocumentNavigation(request)) {
          await reply.code(303).header('Location', entry.refusedPage).send();
          return reply;
        }
      }
      await reply.code(403).send({ error: 'forbidden_origin' });
      return reply;
    }
  });

  // `onSend` laeuft fuer jede Antwort — auch fuer die des Fehlerhandlers und des 404-Handlers.
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    if (isOperator(request)) {
      reply.header('Content-Security-Policy', operatorPolicy);
      if (formTarget !== undefined) reply.header('Referrer-Policy', 'strict-origin');
      reply.headers(OPERATOR_HEADERS);
    } else {
      reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    }
    return payload;
  });
};

// Die Hooks muessen fuer alle Routen gelten; das Symbol hebt Fastifys Kapselung auf wie
// `fastify-plugin`, ohne die Zusatzabhaengigkeit.
Object.defineProperty(securityHeadersPlugin, Symbol.for('skip-override'), { value: true });
