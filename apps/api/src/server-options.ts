import { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createServer as createHttpsServer } from 'node:https';
import {
  fastifyChildLoggerFactory,
  hardenLogger,
  loggerOptions,
  type LogTarget,
} from './logger.js';
import { frameworkErrors, proxyTrust, type ProxyGate } from './proxy.js';
import { LIVE_STREAM_ROUTE } from './routes/live.js';

// Einstellungen, mit denen Fastify entsteht: Protokoll, Herkunft der Anfrage, TLS.

export interface ServerOptions {
  readonly log?: LogTarget;
  readonly tls?: { readonly key: Buffer; readonly cert: Buffer };
  // Betriebsart hinter dem Tuersteher (ADR 0061): seine eine Adresse. Gesetzt glaubt die App die
  // Absender-Angabe nur von ihm und nimmt sonst nur Loopback an; ohne Angabe wie bisher.
  readonly trustedProxy?: string;
}

// Anfragen an die offene Leitung stehen nicht im Anfrage-Protokoll: Beginn und Dauer einer Verbindung zeigten, wann an
// einem Tablet gearbeitet wird (ADR 0076 Punkt 4). Was dort schiefgeht, protokolliert die Route selbst.
function requestLogging(): LogController {
  return new LogController({
    disableRequestLogging: (request) => request.routeOptions.url === LIVE_STREAM_ROUTE,
  });
}

export function serverOptions(
  options: ServerOptions,
  gate: ProxyGate | undefined,
  // Aufteilung der Wege nach Rechnername, nur mit Betreiber-Bereich.
  routerOptions: FastifyServerOptions['routerOptions'],
): FastifyServerOptions {
  const logger = options.log === undefined ? false : loggerOptions(options.log);
  // Ausdruecklich, nicht nur Fastify-5-Standard: ein Client-Header darf nie die reqId jeder Logzeile
  // bestimmen (Regel 8).
  // Hinter dem Tuersteher glaubt `request.ip` nur dessen Eintrag (ADR 0061 Punkt 2); sonst die Socket-Adresse.
  const trustProxy = options.trustedProxy === undefined ? false : proxyTrust(options.trustedProxy);
  // Fastifys eigene Antworten auf kaputte URLs: durch die Sperre und ohne Echo des Pfads.
  const base = {
    logger,
    ...(logger === false ? {} : { childLoggerFactory: fastifyChildLoggerFactory }),
    requestIdHeader: false,
    logController: requestLogging(),
    trustProxy,
    frameworkErrors: frameworkErrors(gate),
    // In den Router-Einstellungen: dieselbe Wirkung wie auf oberster Ebene, die Fastify als veraltet meldet (FSTDEP022).
    ...(routerOptions === undefined ? {} : { routerOptions }),
  } as const;
  const tls = options.tls;
  if (tls === undefined) return base;
  // https.Server erfuellt den Typ von http.Server, Fastify bleibt dadurch beim Standard-Servertyp.
  return {
    ...base,
    serverFactory: (handler) => createHttpsServer({ key: tls.key, cert: tls.cert }, handler),
  };
}

// Die Bindungen von Kind-Loggern (auch `request.log`) laufen am Hook des Loggers vorbei; ohne eingerichteten
// Logger gibt es nichts zu bereinigen. Fastify legt `request.log` mit `reqId` an; nur diese Bindung darf das
// Feld setzen, eine gleichnamige Bindung der App wird umbenannt. Die Fabrik, die diese Bindung kennzeichnet,
// steht deshalb schon in `serverOptions`.
export function withHardenedLogger(app: FastifyInstance, options: ServerOptions): FastifyInstance {
  if (options.log !== undefined) hardenLogger(app.log);
  return app;
}
