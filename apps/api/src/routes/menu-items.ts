import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify';
import {
  archiveMenuItem,
  assignMenuItemPriceSize,
  changeMenuItemDetails,
  changeMenuItemLegal,
  createMenuItem,
  readMenuMaintenance,
  restoreMenuItem,
  setMenuItemAvailability,
  setMenuItemSinglePrice,
  updateMenuItem,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AssignMenuItemPriceSizeBodySchema,
  ChangeMenuItemDetailsBodySchema,
  ChangeMenuItemLegalBodySchema,
  ChangeMenuItemPricesBodySchema,
  CreateMenuItemBodySchema,
  DroppedPricesUnconfirmedSchema,
  MenuItemActionBodySchema,
  MenuItemActionInputSchema,
  SetMenuItemAvailabilityBodySchema,
  SetMenuItemSinglePriceBodySchema,
  CreateMenuItemResponseSchema,
  MenuItemCommandResponseSchema,
  SetMenuItemSizePriceResponseSchema,
  MenuMaintenanceSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

const OPERATOR_MAY = operatorMay('menu');

// Antwort-Schemas je Befehl: zuerst das des Erfolgs, dann die der Ablehnungen mit Einzelheiten.
const MENU_ITEM_COMMAND_OR_REFUSED = [
  MenuItemCommandResponseSchema,
  DroppedPricesUnconfirmedSchema,
] as const;
const SET_MENU_ITEM_SIZE_PRICE = [SetMenuItemSizePriceResponseSchema] as const;

// Kartenpflege je Gericht (FA-12): anlegen, Preis je Groesse, Name/Nummer/Kategorie, Allergene und Steuersatz (nur mit
// bestaetigter Warnung, die der Kern gegen den gespeicherten Stand prueft), „momentan aus", von der Karte nehmen,
// wiederherstellen, einen Einheitspreis setzen oder in eine Groesse umwandeln (ADR 0054 Nachtrag), dazu die Lesung der
// Pflege. Umhaengen in eine andere Kategorie laeuft ueber `details`: Fallen dabei Preise weg, 409
// `confirmation_stale`, bis der Body genau sie in `dropped_variant_ids` bestaetigt. Wer was darf, sagt die Rollenregel
// des Kerns: Die Annahme darf „momentan aus" und von der Karte nehmen, alles andere nur der Inhaber. Fuer die
// Inhaber-Wege steht das Gate zusaetzlich vor der Body-Pruefung, damit Nicht-Inhaber nichts ueber die Body-Form
// erfahren und kein Budget verbrauchen; der Kern prueft die Rolle trotzdem selbst. Tenant, Rolle und Akteur kommen nur aus der Sitzung, die
// strict Bodies kennen diese Felder nicht. Fremdes ist per RLS unsichtbar → 404; eine ungueltige ID antwortet
// genauso. Die bestellbare Karte liest die Pflege ueber `GET /menu`, wie die Annahme (Regel 9).

export interface MenuItemRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die Zutatenpflege: Die Pflege nimmt der Annahme beim Bestellen kein Budget.
  readonly throttle: KeyedThrottle;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const ItemIdSchema = MenuItemActionInputSchema.shape.item_id;

export const menuItemRoutes: FastifyPluginAsync<MenuItemRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  // Je Geraet, je Tenant und global.
  const throttle: preHandlerAsyncHookHandler = throttlePreHandler(
    opts.throttle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.owner_menu',
  );
  const ownerWrite = { ...OPERATOR_MAY, preHandler: [requireOwner, throttle] };
  const anyRoleWrite = { ...OPERATOR_MAY, preHandler: [throttle] };

  // Nicht gedrosselt wie `GET /menu`: Lesen aendert nichts.
  app.get('/menu/maintenance', { preHandler: [requireOwner] }, async (request, reply) => {
    const auth = authOf(request);
    const read = await withTenant(auth.tenantId, (tx) =>
      readMenuMaintenance(tx, {
        // Nur die ID, nie Name oder Preis.
        onInvalid: (itemId) =>
          request.log.warn(
            { tenant_id: auth.tenantId, item_id: itemId },
            'menu maintenance: item skipped',
          ),
      }),
    );
    return reply.code(200).send(checkReply(MenuMaintenanceSchema, read));
  });

  app.post('/menu/items', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuItemBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [CreateMenuItemResponseSchema], (tx) =>
      createMenuItem(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/prices', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ChangeMenuItemPricesBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      updateMenuItem(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/details', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ChangeMenuItemDetailsBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_ITEM_COMMAND_OR_REFUSED, (tx) =>
      changeMenuItemDetails(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/legal', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ChangeMenuItemLegalBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      changeMenuItemLegal(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/availability', anyRoleWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetMenuItemAvailabilityBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      setMenuItemAvailability(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/archive', anyRoleWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuItemActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      archiveMenuItem(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/restore', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuItemActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      restoreMenuItem(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Einheitspreis fuer ein abgenommenes Gericht ohne jeden aktiven Preis, mit den Aufpreisen der aktiven Extras; steht
  // schon ein Preis, 409 `has_price`.
  app.post<IdParams>('/menu/items/:id/single-price', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetMenuItemSinglePriceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, SET_MENU_ITEM_SIZE_PRICE, (tx) =>
      setMenuItemSinglePrice(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Der Einheitspreis wird Preis einer Groesse der eigenen Kategorie; Preis, Zeile und Aufpreise bleiben.
  app.post<IdParams>('/menu/items/:id/single-price/size', ownerWrite, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AssignMenuItemPriceSizeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuItemCommandResponseSchema], (tx) =>
      assignMenuItemPriceSize(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
