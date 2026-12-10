import type { FastifyReply, FastifyRequest, FastifyServerOptions } from 'fastify';
import { hostNameOf } from '../proxy.js';

// Harte Aufteilung nach Rechnername (ADR 0070 Punkt 1): Unter dem Betreiber-Namen gibt es nur `/api/operator/*` und die
// gebaute Betreiber-App, unter jedem anderen Namen nie. Gelesen wird die rohe `Host`-Kopfzeile, nie der von Fastify
// abgeleitete Rechnername, der hinter dem Tuersteher einer mitgeschickten `X-Forwarded-Host`-Angabe folgt (ADR 0061
// Punkt 7). Beide Richtungen antworten wie ein unbekannter Weg, ohne Hinweis auf den jeweils anderen Bereich.

export const OPERATOR_API_PREFIX = '/api/operator';
const API_PREFIX = '/api';

function pathOf(url: string): string {
  return url.split('?', 1)[0] ?? '';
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

// Ein Betreiber-Name fuer den lokalen Weg (ADR 0070 Nachtrag 2026-12-09): `localhost` oder ein Name darunter. Browser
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
// bekommen, entscheiden die Bereichs-Bedingung und der 404-Handler. Den Pfad vergleicht er wortwoertlich; eine anders
// kodierte Schreibweise faellt unter dem Betreiber-Namen damit auf 404. Dass eine solche Schreibweise unter dem
// Restaurant-Namen keinen Betreiber-Weg erreicht, prueft zusaetzlich der Betreiber-Teil selbst (`routes.ts`).
export function createOperatorHostSplit(operatorHost: string) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    const operatorPath = isOperatorPath(request.url);
    if (!isOperatorHost(request, operatorHost)) {
      return operatorPath ? sendNotFound(reply) : undefined;
    }
    const page = (request.method === 'GET' || request.method === 'HEAD') && !isApiPath(request.url);
    return operatorPath || page ? undefined : sendNotFound(reply);
  };
}
