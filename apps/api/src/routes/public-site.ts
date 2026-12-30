import { previewWebsiteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { WebsitePreviewInputSchema, WebsitePreviewResultSchema } from '@fluvo/schemas/site';
import type { FastifyPluginAsync } from 'fastify';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody } from '../http-result.js';
import { createSiteGate } from '../site-gate.js';
import { sendNeutral, tenantIdOfSite } from '../site-tenant.js';
import type { IpThrottleConfig } from '../throttle.js';

// Der Bereich der Website (ADR 0081 Punkt 2): Vorschau und Bestellen liegen unter einem gemeinsamen Pfad, und die Tuer
// steht ueber dem ganzen Pfad, nicht am einzelnen Weg. So kann kein neuer Weg die Pruefung vergessen, und ein Fremder
// erfaehrt nicht, welche Wege es gibt. Der Leseweg der Karte (`public-menu.ts`) bleibt ausserhalb und offen.

export const PUBLIC_SITE_PREFIX = '/public/site';

// Der Body wird vor der Bremse je Gast gelesen; ohne eigene Grenze waere es bis zu 1 MiB. Der groesste Warenkorb, den die
// Form zulaesst (50 Positionen mit allen Extras und Wahlen), braucht rund 37 KB.
const PREVIEW_BODY_LIMIT_BYTES = 64 * 1024;

// Was die App fuer den Bereich braucht. Ohne Angabe oder ohne Schluessel gibt es ihn nicht (404).
export interface SiteOptions {
  readonly keys: readonly string[];
}

export interface PublicSiteRoutesOptions {
  readonly deps: ApiDeps;
  readonly site: SiteOptions | undefined;
  readonly rejectedKeyThrottle: IpThrottleConfig;
  // Je Internet-Anschluss des Gastes.
  readonly previewThrottle: IpThrottleConfig;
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
  app.setNotFoundHandler(async (_request, reply) => sendNeutral(reply));

  // Summe, Gebuehr und Zeit eines Warenkorbs. POST, weil PLZ und Ortsteil nie in eine Adresszeile gehoeren; geschrieben
  // wird nichts. Was das Restaurant so nicht annimmt, ist eine Antwort (200 mit `ok: false`), kein Fehler des Aufrufs.
  // Bremse und Form kommen vor jeder Abfrage; erst dann folgt das Restaurant aus dem mitgegebenen Rechnernamen.
  const throttlePreview = gate.limitGuests(opts.previewThrottle, 'throttle.site_preview');
  const preview = { bodyLimit: PREVIEW_BODY_LIMIT_BYTES, preHandler: throttlePreview };
  app.post('/preview', preview, async (request, reply) => {
    const body = await parseBody(WebsitePreviewInputSchema, request.body, reply);
    if (body === undefined) return reply;
    const tenantId = await tenantIdOfSite(request.query);
    if (tenantId === undefined) return sendNeutral(reply);
    const result = await withTenant(tenantId, (tx) => previewWebsiteOrder(tx, body, opts.deps));
    return reply.code(200).send(checkReply(WebsitePreviewResultSchema, result));
  });
};
