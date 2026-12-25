import type { FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import { hostNameOf } from '../proxy.js';

// Harte Aufteilung nach Rechnername (ADR 0071 Punkt 1): Unter dem Betreiber-Namen gibt es nur `/api/operator/*` und die
// gebaute Betreiber-App, unter jedem anderen Namen nie. Gelesen wird die rohe `Host`-Kopfzeile, nie der von Fastify
// abgeleitete Rechnername, der hinter dem Tuersteher einer mitgeschickten `X-Forwarded-Host`-Angabe folgt (ADR 0061
// Punkt 7). Beide Richtungen antworten wie ein unbekannter Weg, ohne Hinweis auf den jeweils anderen Bereich.

export const OPERATOR_API_PREFIX = '/api/operator';
const API_PREFIX = '/api';

// Der Pfad einer Anfrage, wie der Router ihn liest: Er nimmt auch eine ganze Adresse statt eines Pfads an, trennt bei
// `?` und `#` und entschluesselt die Prozent-Schreibweise genau einmal. Eine kaputte Kodierung findet auch beim Router
// keinen Weg und bleibt, wie sie ist.
export function pathOf(url: string): string {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').split(/[?#]/, 1)[0] ?? '';
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

export function isOperatorPath(url: string): boolean {
  const path = pathOf(url);
  return path === OPERATOR_API_PREFIX || path.startsWith(`${OPERATOR_API_PREFIX}/`);
}

// Unter /api antwortet nie eine App: ein Tippfehler im API-Pfad soll ein 404 sein, kein HTML.
export function isApiPath(url: string): boolean {
  const path = pathOf(url);
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`);
}

// Ein Betreiber-Name fuer den lokalen Weg (ADR 0071 Nachtrag 2026-12-09): `localhost` oder ein Name darunter. Browser
// behandeln nur diese Namen ohne HTTPS als sicheren Kontext; eine Loopback-Adresse als Name zaehlt bewusst nicht.
export function isLocalOperatorName(host: string): boolean {
  const name = host.toLowerCase();
  return name === 'localhost' || name.endsWith('.localhost');
}

export function isOperatorHost(request: FastifyRequest, operatorHost: string): boolean {
  return hostNameOf(request.raw.headers.host) === operatorHost;
}

// Dieselbe Antwort wie der 404-Handler der App fuer einen unbekannten Weg.
export async function sendNotFound(reply: FastifyReply): Promise<FastifyReply> {
  return reply.code(404).send({ error: 'not_found' });
}

// Bereich einer Anfrage als Routing-Bedingung: Die Dateien beider Apps liegen unter denselben Pfaden (`/`,
// `/index.html`, `/assets/…`); erst die Bedingung laesst beide Auslieferungen nebeneinander zu, und jede trifft nur
// unter ihrem Namen. Abgeleitet aus derselben rohen Kopfzeile wie oben.
export const AREA_CONSTRAINT = 'area';
export type Area = 'operator' | 'restaurant';
type ConstraintStrategy = NonNullable<
  NonNullable<FastifyServerOptions['routerOptions']>['constraints']
>[string];
type RouteHandler = Parameters<ReturnType<ConstraintStrategy['storage']>['set']>[1];

export function areaConstraint(operatorHost: string): ConstraintStrategy {
  return {
    name: AREA_CONSTRAINT,
    // Wege ohne Bedingung (alle API-Wege) gelten unter beiden Namen weiter; die Aufteilung oben trennt sie.
    mustMatchWhenDerived: false,
    storage() {
      const handlers = new Map<unknown, RouteHandler>();
      return {
        get: (value) => handlers.get(value) ?? null,
        set: (value, handler) => {
          handlers.set(value, handler);
        },
      };
    },
    // Ein Tippfehler im Bereich einer Route soll den Start brechen, nicht still unerreichbare Dateien ergeben.
    validate(value) {
      if (value !== 'operator' && value !== 'restaurant') {
        throw new Error('Unbekannter Bereich in einer Routen-Bedingung.');
      }
    },
    deriveConstraint(req): Area {
      return hostNameOf(req.headers.host) === operatorHost ? 'operator' : 'restaurant';
    },
  };
}

// Erster Schritt nach Tuersteher- und Namens-Sperre, vor Drosseln, Sitzung und Datenbank. Unter dem Betreiber-Namen
// kommen nur Betreiber-Wege und Seitenaufrufe (GET/HEAD ausserhalb /api) weiter; welche Datei oder App-Huelle sie
// bekommen, entscheiden die Bereichs-Bedingung und der 404-Handler.
//
// Ob eine Anfrage einem Bereich gehoert, sagt zuerst der Weg, den der Router fuer sie gefunden hat: Damit ist gleich,
// wie die Adresse geschrieben ist (`/%61pi/orders` ist `/api/orders`). Der gelesene Pfad kommt dazu, weil eine Anfrage
// ohne Treffer keinen Weg hat. Widersprechen sich beide, zaehlt der strengere: unter dem Betreiber-Namen muessen beide
// passen, unter dem Restaurant-Namen darf keiner auf den Betreiber-Bereich zeigen. Zusaetzlich prueft der
// Betreiber-Teil seinen Namen selbst (`routes.ts`).
export function createOperatorHostSplit(operatorHost: string) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    const route = request.routeOptions.url;
    const spellings = route === undefined ? [request.url] : [route, request.url];
    if (!isOperatorHost(request, operatorHost)) {
      return spellings.some(isOperatorPath) ? sendNotFound(reply) : undefined;
    }
    const page =
      (request.method === 'GET' || request.method === 'HEAD') && !spellings.some(isApiPath);
    return spellings.every(isOperatorPath) || page ? undefined : sendNotFound(reply);
  };
}
