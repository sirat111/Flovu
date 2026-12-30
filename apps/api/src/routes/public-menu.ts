import type { FastifyPluginAsync } from 'fastify';
import { readPublicMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { incompleteMenuItemKey, type FieldIssue, type IncompleteMenuItem } from '@fluvo/schemas';
import { PublicMenuSchema } from '@fluvo/schemas/site';
import type { ApiDeps } from '../deps.js';
import { checkReply } from '../http-result.js';
import { createTenantNotes } from '../maintenance-notes.js';
import { sendNeutral, tenantIdOfSite } from '../site-tenant.js';
import { createIpThrottle, ipThrottlePreHandler, type IpThrottleConfig } from '../throttle.js';

// Oeffentlicher Leseweg der Karte samt Liefergebieten und Oeffnungszustand fuer die Website (ADR 0078 Punkte 2, 5 und
// 6, ADR 0081 Punkt 4): ohne Anmeldung, nur GET. Die Website gibt die vom Gast aufgerufene Adresse ausdruecklich als
// Parameter mit; nur aus ihm folgt das Restaurant, nie aus Sitzung, `Host`, `X-Forwarded-Host` oder einem weiteren
// Parameter. Erst wird der Name ohne Port nachgeschlagen (eigene Transaktion ohne Tenant), danach wird nur unter
// `withTenant` gelesen.
//
// Fehlender, ungueltiger und unbekannter Name bekommen dieselbe Antwort wie ein unbekannter Weg der App: kein Echo,
// keine Auskunft, ob es das Restaurant gibt. Der Name steht in keiner Logzeile; geloggt werden Kennungen. Scheitert
// das Nachschlagen unerwartet, antwortet der Fehler-Handler der App mit 500, ebenfalls ohne den Namen.

export interface PublicMenuRoutesOptions {
  readonly deps: ApiDeps;
  readonly ipThrottle: IpThrottleConfig;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
}

// Startwert, am Testserver nachzustellen (ADR 0078 Punkt 6): 120 je Minute und Quell-Adresse. Die Website ruft die Karte
// je Seitenaufruf serverseitig ab; die Stufe begrenzt eine einzelne Quelle, die in einer Schleife fragt oder Namen
// durchprobiert. Kein Deckel ueber alle Adressen, den Speicher begrenzt die Schluessel-Obergrenze (ADR 0035).
export const DEFAULT_PUBLIC_MENU_IP_THROTTLE: IpThrottleConfig = {
  limit: 120,
  windowMs: 60_000,
  maxKeys: 10_000,
};

export const publicMenuRoutes: FastifyPluginAsync<PublicMenuRoutesOptions> = async (app, opts) => {
  // Je App-Instanz: ein dauerhaft kaputt gepflegter Artikel steht nur einmal im Log. Schluessel tragen den Tenant,
  // damit sich Restaurants nie gegenseitig die Warnzeile wegnehmen.
  const noteFor = createTenantNotes(opts.notesPerTenant);
  // Vor dem Nachschlagen: Auch ungueltige und unbekannte Namen kosten Budget, sonst liesse sich frei durchprobieren.
  const throttle = ipThrottlePreHandler(
    createIpThrottle(opts.ipThrottle),
    opts.deps.now,
    'throttle.public_menu',
  );

  app.get('/public/menu', { preHandler: throttle }, async (request, reply) => {
    const tenantId = await tenantIdOfSite(request.query);
    if (tenantId === undefined) return sendNeutral(reply);
    // Feldpfade und Zod-Codes je ausgelassenem Eintrag, nur fuers Log (nie Werte, nie in der Antwort).
    const skipped: {
      readonly entry: IncompleteMenuItem;
      readonly issues: readonly FieldIssue[];
    }[] = [];
    const menu = await withTenant(tenantId, (tx) =>
      readPublicMenu(tx, {
        now: opts.deps.now(),
        onInvalid: (entry, issues) => skipped.push({ entry, issues }),
      }),
    );
    for (const { entry, issues } of skipped) {
      const decision = noteFor(tenantId, incompleteMenuItemKey(entry));
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: tenantId, limit: opts.notesPerTenant },
          'public menu: further maintenance notes suppressed',
        );
      }
      if (decision !== 'log') continue;
      // Nur IDs, Grund und Feldpfade — IDs duerfen geloggt werden, Namen, Preise und der Rechnername nie.
      const { problem, ...ids } = entry;
      request.log.warn(
        { tenant_id: tenantId, ...ids, problem, issues },
        'public menu: entry left out',
      );
    }
    return reply.code(200).send(checkReply(PublicMenuSchema, menu));
  });
};
