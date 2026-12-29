import type { FastifyPluginAsync } from 'fastify';
import type { ApiDeps } from '../deps.js';
import { createSiteGate } from '../site-gate.js';
import type { IpThrottleConfig } from '../throttle.js';

// Der Bereich der Website (ADR 0081 Punkt 2): Vorschau und Bestellen liegen unter einem gemeinsamen Pfad, und die Tuer
// steht ueber dem ganzen Pfad, nicht am einzelnen Weg. So kann kein neuer Weg die Pruefung vergessen, und ein Fremder
// erfaehrt nicht, welche Wege es gibt. Der Leseweg der Karte (`public-menu.ts`) bleibt ausserhalb und offen.

export const PUBLIC_SITE_PREFIX = '/public/site';

// Was die App fuer den Bereich braucht. Ohne Angabe oder ohne Schluessel gibt es ihn nicht (404).
export interface SiteOptions {
  readonly keys: readonly string[];
}

export interface PublicSiteRoutesOptions {
  readonly deps: ApiDeps;
  readonly site: SiteOptions | undefined;
  readonly rejectedKeyThrottle: IpThrottleConfig;
}

export const publicSiteRoutes: FastifyPluginAsync<PublicSiteRoutesOptions> = async (app, opts) => {
  const keys = opts.site?.keys ?? [];
  // Ohne Schluessel antwortet der 404 des Servers, auch einer Anfrage, die einen Schluessel mitschickt.
  if (keys.length === 0) return;

  const gate = createSiteGate({
    deps: opts.deps,
    keys,
    rejectedKeyThrottle: opts.rejectedKeyThrottle,
    report: app.errorReport,
  });
  app.addHook('onRequest', gate.admit);
  // Ein eigener Handler, damit die Tuer auch fuer unbekannte Wege des Bereichs gilt; die Antwort ist die der App.
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not_found' }));
};
