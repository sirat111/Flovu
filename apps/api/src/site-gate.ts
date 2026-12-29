import { UNMATCHED_ROUTE, type ServerErrorKind } from '@fluvo/schemas';
import type {
  FastifyReply,
  FastifyRequest,
  onRequestAsyncHookHandler,
  preHandlerAsyncHookHandler,
} from 'fastify';
import { isIP } from 'node:net';
import type { ApiDeps } from './deps.js';
import type { ErrorReportPoint } from './error-report/point.js';
import { GUEST_ADDRESS_HEADER, SITE_KEY_HEADER, siteKeyMatches } from './site-key.js';
import {
  createCountingGate,
  createIpThrottle,
  type CountingGate,
  type IpThrottle,
  type IpThrottleConfig,
  type IpThrottleDecision,
} from './throttle.js';

// Tuer des Website-Bereichs (ADR 0081 Punkte 2 und 6). Vor dem Lesen des Bodys entscheidet der Dienst-Schluessel; jede
// Ablehnung ist byte-gleich und sagt nicht, was fehlt. Erst danach glaubt die App die Internet-Adresse des Gastes, nach
// der die Wege je Anschluss bremsen. Fehlt sie bei richtigem Schluessel, ist die Website falsch eingestellt: Das wird
// abgelehnt statt unter einer gemeinsamen Adresse gezaehlt, denn dann bremste ein Gast alle anderen.
//
// Weder Schluessel noch Gast-Adresse stehen je in einer Logzeile, Meldung oder Antwort (Regel 8).

const WARNING_WINDOW_MS = 60_000;

export interface SiteGateOptions {
  readonly deps: Pick<ApiDeps, 'now'>;
  readonly keys: readonly string[];
  // Je Absender, nur fuer abgelehnte Schluessel; der richtige zaehlt nie.
  readonly rejectedKeyThrottle: IpThrottleConfig;
  readonly report: ErrorReportPoint;
}

export interface SiteGate {
  // Als `onRequest` ueber dem ganzen Bereich.
  readonly admit: onRequestAsyncHookHandler;
  // Bremse eines Weges je Internet-Adresse des Gastes, mit eigenem Zaehler je Aufruf; nur hinter `admit`.
  limitGuests(config: IpThrottleConfig, event: string): preHandlerAsyncHookHandler;
}

async function sendTooMany(
  reply: FastifyReply,
  decision: IpThrottleDecision,
): Promise<FastifyReply> {
  await reply
    .code(429)
    .header('Retry-After', String(decision.retryAfterSeconds))
    .send({ error: 'too_many_requests' });
  return reply;
}

// Eine mehrfach gesendete Kopfzeile und eine Liste von Adressen sind keine Angabe: Welche der Gast ist, waere geraten.
function guestAddressOf(request: FastifyRequest): string | undefined {
  const value = request.headers[GUEST_ADDRESS_HEADER];
  return typeof value === 'string' && isIP(value) !== 0 ? value : undefined;
}

export function createSiteGate(options: SiteGateOptions): SiteGate {
  const { deps, keys, report } = options;
  const rejectedKeys: IpThrottle = createIpThrottle(options.rejectedKeyThrottle);
  const keyWarning = createCountingGate(WARNING_WINDOW_MS);
  const addressWarning = createCountingGate(WARNING_WINDOW_MS);
  const guests = new WeakMap<FastifyRequest, string>();

  // Hoechstens einmal je Fenster als Warnzeile (mit der Zahl der seither unterdrueckten) und als Meldung.
  function note(
    request: FastifyRequest,
    warning: CountingGate,
    line: { readonly event: string; readonly message: string },
    meldung: { readonly kind: ServerErrorKind; readonly errorType: string },
  ): void {
    const suppressed = warning.pass(deps.now());
    if (suppressed === undefined) return;
    request.log.warn({ event: line.event, suppressed }, line.message);
    report.server(meldung.kind, null, {
      route: request.routeOptions.url ?? UNMATCHED_ROUTE,
      errorType: meldung.errorType,
    });
  }

  return {
    admit: async (request, reply) => {
      if (!siteKeyMatches(request.headers[SITE_KEY_HEADER], keys)) {
        note(
          request,
          keyWarning,
          {
            event: 'site.key_rejected',
            message: 'site: request without a valid service credential refused',
          },
          { kind: 'server.site_key_rejected', errorType: 'site_key_rejected' },
        );
        const decision = rejectedKeys.hit(request.ip, deps.now());
        if (!decision.allowed) return sendTooMany(reply, decision);
        await reply.code(403).send({ error: 'forbidden' });
        return reply;
      }
      const guest = guestAddressOf(request);
      if (guest === undefined) {
        note(
          request,
          addressWarning,
          {
            event: 'site.guest_address_unusable',
            message: 'site: request without a usable guest connection refused',
          },
          {
            kind: 'server.site_guest_address_unusable',
            errorType: 'site_guest_address_unusable',
          },
        );
        await reply.code(400).send({ error: 'invalid_input' });
        return reply;
      }
      guests.set(request, guest);
      return undefined;
    },

    limitGuests: (config, event) => {
      const throttle = createIpThrottle(config);
      return async (request, reply) => {
        const guest = guests.get(request);
        // Ein Weg mit Bremse, aber ausserhalb des Bereichs, waere ein Programmierfehler: nie ungebremst durchlassen.
        if (guest === undefined) throw new Error('site: guest limit without the gate before it');
        const decision = throttle.hit(guest, deps.now());
        if (decision.allowed) return undefined;
        if (decision.logCap)
          request.log.warn({ event }, 'throttle: per-guest-connection limit reached');
        return sendTooMany(reply, decision);
      };
    },
  };
}
