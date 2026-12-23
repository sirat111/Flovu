import type { FastifyPluginAsync } from 'fastify';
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
import { createTenantNotes, logInvalidResponse } from '../maintenance-notes.js';
import { authOf, deviceThrottleKey, operatorMay } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Lesewege der Annahme zum Bestellen: die Karte und die Artikelsuche. Tenant kommt nur aus der Sitzung;
// Annahme und Inhaber lesen gleich. Die Antwort wird vor dem Senden gegen ihr Schema geprueft.

export interface MenuRoutesOptions {
  readonly deps: ApiDeps;
  // Drossel der Artikelsuche, eigene Instanz: beim Tippen darf sie der Rufnummernsuche kein Budget
  // nehmen und umgekehrt (ADR 0036 D2).
  readonly searchThrottle: KeyedThrottle;
  // Drossel der Stammdaten, eine Instanz mit den Orten des Liefergebiets geteilt (ADR 0061 Punkt 8, Q52).
  readonly masterDataThrottle: KeyedThrottle;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
}

export const menuRoutes: FastifyPluginAsync<MenuRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  // Je App-Instanz: die Karte wird oft geladen; ein dauerhaft kaputt gepflegter Artikel soll nur einmal
  // im Log stehen. Schluessel tragen den Tenant, damit sich Restaurants nie gegenseitig beeinflussen.
  const noteFor = createTenantNotes(opts.notesPerTenant);
  // Nach der Sitzungspruefung (der Schluessel kommt aus der Sitzung) und vor dem Lesen der Karte.
  const throttleMasterData = throttlePreHandler(
    opts.masterDataThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.master_data',
  );

  // Ein kaputt gepflegter Artikel faellt einzeln von der Karte (`incomplete`, nur ID und Grund) und
  // steht personenfrei als Warnung im Log — die Karte funktioniert weiter. 500 nur bei einem
  // Programmfehler, wenn die Antwort trotz Einzelpruefung ihr Schema verletzt.
  app.get('/menu', { preHandler: throttleMasterData }, async (request, reply) => {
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
            : problem === 'invalid_ingredient'
              ? 'menu: ingredient skipped'
              : 'menu: item skipped',
      );
    }
    const checked = OrderingMenuSchema.safeParse(menu);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_menu_response', auth.tenantId, checked.error);
      throw new Error('GET /menu: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Gedrosselt je Geraet, je Tenant und global; gezaehlt wird vor der Body-Pruefung, damit auch Bodies,
  // die das Schema verletzen, Budget kosten. Die Geraete-ID lebt nur im Speicher der Drossel.
  const throttleSearch = throttlePreHandler(
    opts.searchThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.menu_search',
  );

  // Der Begriff steht nur im Body (ADR 0038); ein Query-Parameter wird nicht gelesen. Vorgeschlagen
  // wird nur, was auf der Karte bestellbar steht.
  app.post(
    '/menu/search',
    { ...operatorMay('orders'), preHandler: throttleSearch },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(MenuSearchBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const suggestions = await withTenant(auth.tenantId, (tx) =>
        searchOrderingMenu(tx, body.query),
      );
      const checked = MenuSearchResponseSchema.safeParse({ suggestions });
      if (!checked.success) {
        logInvalidResponse(request, 'invalid_menu_response', auth.tenantId, checked.error);
        throw new Error('POST /menu/search: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    },
  );
};
