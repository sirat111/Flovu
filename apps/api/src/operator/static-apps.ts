import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AREA_CONSTRAINT, isApiPath, isOperatorHost, pathOf, type Area } from './host-split.js';

// Ausliefern der beiden gebauten Apps, getrennt nach Rechnername. Hier und nicht neben der Restaurant-App, weil die
// Trennung aus `host-split.ts` kommt; ausser diesem Ordner duerfen sie nur `app.ts` und `server.ts` importieren.

export interface StaticAppsOptions {
  // Ordner der gebauten Staff-App; gesetzt liefert der Server sie same-origin aus (ADR 0035 Punkt 2).
  readonly staticDir?: string;
  // Name und gebaute App des Betreiber-Bereichs, wenn er an ist.
  readonly operator?: { readonly host: string; readonly staticDir?: string };
}

// Ist der Betreiber-Bereich an, traegt jede Datei-Route die Bereichs-Bedingung: Beide Apps haben `/`, `/index.html`
// und `/assets/…`, und jede Datei trifft nur unter ihrem Namen. `wildcard: false`: nur beim Start vorhandene Dateien
// bekommen eine Route, Dateien mit Punkt am Anfang keine; alles andere landet im 404-Handler. Kein
// Dateisystem-Zugriff fuer beliebige Pfade.
//
// Verdichtet wird nichts im Lauf: Beim Bau der Restaurant-App liegen `.br` und `.gz` neben jeder Textdatei
// (`apps/web-staff/vite.config.ts`), und nur dieser Weg liefert sie aus. Antworten der API und die Live-Meldung (ADR 0076)
// bleiben so immer unverdichtet und ungepuffert (ADR 0035, Nachtrag).
export function registerStaticApps(app: FastifyInstance, options: StaticAppsOptions): void {
  const operator = options.operator;
  const area = (value: Area) =>
    operator === undefined ? {} : { constraints: { [AREA_CONSTRAINT]: value } };
  if (options.staticDir !== undefined) {
    app.register(fastifyStatic, {
      root: options.staticDir,
      wildcard: false,
      preCompressed: true,
      // Die verdichteten Fassungen haben keine eigene Adresse.
      globIgnore: ['**/*.br', '**/*.gz'],
      ...area('restaurant'),
    });
  }
  if (operator?.staticDir !== undefined) {
    // `sendFile` gibt es nur einmal je App; den Rueckfall bedient es mit ausdruecklichem Ordner.
    app.register(fastifyStatic, {
      root: operator.staticDir,
      wildcard: false,
      decorateReply: options.staticDir === undefined,
      ...area('operator'),
    });
  }
}

// `hasRoute` liest einen Pfad als Routen-Muster und wirft bei einem ungueltigen. Keine gebaute Datei traegt diese Zeichen
// im Namen.
const ROUTE_PATTERN_CHARS = /[:*]/;

// Unter diesem Pfad legt der Bau die Teil-Dateien der App ab; eine Seite der App beginnt nie so.
const APP_PARTS_PATH = '/assets/';

// Ordner, dessen App-Huelle ein unbekannter Seitenaufruf bekommt, oder `undefined` fuer 404. Der Betreiber-Name bekommt
// nie die Restaurant-App und nur fuer Pfade ohne Dateiendung die Huelle: eine fehlende Datei bleibt 404, statt als
// HTML zu antworten. Der Restaurant-Name bekommt nie die Betreiber-App; eine Datei der Betreiber-App ist dort 404,
// erkannt an ihrer Route, nicht an der Endung. Eine fehlende Teil-Datei der App ist auch dort 404: Als HTML mit Status
// 200 speicherte ein Service Worker sie mitten in einer Auslieferung als Programmteil ab, und die App bliebe leer.
export function appShellDir(
  app: FastifyInstance,
  options: StaticAppsOptions,
  request: FastifyRequest,
): string | undefined {
  if ((request.method !== 'GET' && request.method !== 'HEAD') || isApiPath(request.url)) {
    return undefined;
  }
  const operator = options.operator;
  const path = pathOf(request.url);
  if (operator !== undefined && isOperatorHost(request, operator.host)) {
    const last = path.slice(path.lastIndexOf('/') + 1);
    return last.includes('.') ? undefined : operator.staticDir;
  }
  if (options.staticDir === undefined || path.startsWith(APP_PARTS_PATH)) return undefined;
  const operatorFile =
    operator?.staticDir !== undefined &&
    !ROUTE_PATTERN_CHARS.test(path) &&
    app.hasRoute({ method: 'GET', url: path, constraints: { [AREA_CONSTRAINT]: 'operator' } });
  return operatorFile ? undefined : options.staticDir;
}
