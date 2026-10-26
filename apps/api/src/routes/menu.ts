import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { readOrderingMenu, searchOrderingMenu, type MenuIssue } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  incompleteMenuItemKey,
  MenuSearchBodySchema,
  MenuSearchResponseSchema,
  OrderingMenuSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody } from '../http-result.js';
import { authOf } from '../plugins/auth.js';
import { throttlePreHandler, type SearchThrottle } from '../throttle.js';

// Lesewege der Annahme zum Bestellen: die Karte und die Artikelsuche. Tenant kommt nur aus der Sitzung;
// Annahme und Inhaber lesen gleich. Die Antwort wird vor dem Senden gegen ihr Schema geprueft.

export interface MenuRoutesOptions {
  readonly deps: ApiDeps;
  // Drossel der Artikelsuche, eigene Instanz: beim Tippen darf sie der Rufnummernsuche kein Budget
  // nehmen und umgekehrt (ADR 0036 D2).
  readonly searchThrottle: SearchThrottle;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
}

// Wie viele Tenants sich die Entprellung merkt; der am laengsten nicht abgerufene faellt heraus.
const NOTED_TENANTS = 1000;

type NoteDecision = 'log' | 'seen' | 'suppress_first' | 'suppressed';

// Merkt sich je Tenant, welche Pflege-Hinweise schon im Log stehen. Die Menge ist je Tenant gekappt:
// ein Restaurant mit sehr vielen Fehlern verdraengt nie die Hinweise der anderen. Ist sie voll, wird
// einmal je Tenant gemeldet, dass weitere Hinweise unterdrueckt sind.
function createTenantNotes(perTenant: number): (tenantId: string, key: string) => NoteDecision {
  const tenants = new Map<string, { keys: Set<string>; overflowNoted: boolean }>();
  return (tenantId, key) => {
    let notes = tenants.get(tenantId);
    if (notes === undefined) {
      notes = { keys: new Set(), overflowNoted: false };
      if (tenants.size >= NOTED_TENANTS) {
        const oldest = tenants.keys().next();
        if (oldest.done !== true) tenants.delete(oldest.value);
      }
    }
    // Zuletzt abgerufener Tenant ans Ende, damit der am laengsten ruhende zuerst herausfaellt.
    tenants.delete(tenantId);
    tenants.set(tenantId, notes);
    if (notes.keys.has(key)) return 'seen';
    if (notes.keys.size < perTenant) {
      notes.keys.add(key);
      return 'log';
    }
    if (notes.overflowNoted) return 'suppressed';
    notes.overflowNoted = true;
    return 'suppress_first';
  };
}

interface SafeParseIssue {
  readonly path: ReadonlyArray<PropertyKey>;
  readonly code: string;
}

// Aufklaerbar ohne Werte: nur Tenant, Routen-Muster und je Problem Feldpfad und Zod-Code — nie der Wert
// selbst (z. B. ein Artikelname).
function logInvalidResponse(
  request: FastifyRequest,
  tenantId: string,
  issues: readonly SafeParseIssue[],
): void {
  request.log.error(
    {
      event: 'invalid_menu_response',
      tenant_id: tenantId,
      route: request.routeOptions.url,
      issues: issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        code: issue.code,
      })),
    },
    'menu: response does not match the schema',
  );
}

export const menuRoutes: FastifyPluginAsync<MenuRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  // Je App-Instanz: die Karte wird oft geladen; ein dauerhaft kaputt gepflegter Artikel soll nur einmal
  // im Log stehen. Schluessel tragen den Tenant, damit sich Restaurants nie gegenseitig beeinflussen.
  const noteFor = createTenantNotes(opts.notesPerTenant);

  // Ein kaputt gepflegter Artikel faellt einzeln von der Karte (`incomplete`, nur ID und Grund) und
  // steht personenfrei als Warnung im Log — die Karte funktioniert weiter. 500 nur bei einem
  // Programmfehler, wenn die Antwort trotz Einzelpruefung ihr Schema verletzt.
  app.get('/menu', async (request, reply) => {
    const auth = authOf(request);
    // Feldpfade und Zod-Codes je ausgelassenem Eintrag, nur fuers Log (nie Werte, nie in der Antwort).
    const issuesByEntry = new Map<string, readonly MenuIssue[]>();
    const menu = await withTenant(auth.tenantId, (tx) =>
      readOrderingMenu(tx, {
        onInvalid: (entry, issues) => issuesByEntry.set(incompleteMenuItemKey(entry), issues),
      }),
    );
    for (const entry of menu.incomplete) {
      const key = incompleteMenuItemKey(entry);
      const decision = noteFor(auth.tenantId, key);
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: auth.tenantId, limit: opts.notesPerTenant },
          'menu: further maintenance notes suppressed',
        );
      }
      if (decision !== 'log') continue;
      const issues = issuesByEntry.get(key);
      // Nur IDs, Grund und Feldpfade — IDs duerfen geloggt werden, Namen und Preise nie.
      const { problem, ...ids } = entry;
      request.log.warn(
        { tenant_id: auth.tenantId, ...ids, problem, ...(issues === undefined ? {} : { issues }) },
        problem === 'surcharge_missing'
          ? 'menu: extra without surcharge for a size'
          : problem === 'invalid_option'
            ? 'menu: extra skipped'
            : 'menu: item skipped',
      );
    }
    const checked = OrderingMenuSchema.safeParse(menu);
    if (!checked.success) {
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
      throw new Error('GET /menu: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Gedrosselt je Geraet, je Tenant und global; gezaehlt wird vor der Body-Pruefung, damit auch Bodies,
  // die das Schema verletzen, Budget kosten. Die Geraete-ID lebt nur im Speicher der Drossel.
  const throttleSearch = throttlePreHandler(
    opts.searchThrottle,
    (request) => {
      const auth = authOf(request);
      return { tenantId: auth.tenantId, deviceId: auth.deviceId };
    },
    opts.deps.now,
    'throttle.menu_search',
  );

  // Der Begriff steht nur im Body (ADR 0038); ein Query-Parameter wird nicht gelesen. Vorgeschlagen
  // wird nur, was auf der Karte bestellbar steht.
  app.post('/menu/search', { preHandler: throttleSearch }, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuSearchBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const suggestions = await withTenant(auth.tenantId, (tx) => searchOrderingMenu(tx, body.query));
    const checked = MenuSearchResponseSchema.safeParse({ suggestions });
    if (!checked.success) {
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
      throw new Error('POST /menu/search: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
