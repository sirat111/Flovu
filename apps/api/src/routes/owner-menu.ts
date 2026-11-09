import type { FastifyPluginAsync } from 'fastify';
import {
  archiveMenuItemIngredient,
  archiveMenuOption,
  changeMenuOptionPrices,
  createMenuItemIngredient,
  createMenuOption,
  restoreMenuOption,
  updateMenuItemIngredient,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ArchiveMenuItemIngredientBodySchema,
  ArchiveMenuItemIngredientInputSchema,
  ChangeMenuOptionPricesBodySchema,
  CreateMenuItemIngredientBodySchema,
  CreateMenuItemIngredientInputSchema,
  CreateMenuOptionBodySchema,
  MenuOptionActionBodySchema,
  MenuOptionActionInputSchema,
  UpdateMenuItemIngredientBodySchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Zutaten und Extras im Inhaberbereich (ADR 0049 Punkt 8, ADR 0050 Punkt 5, FA-12). Tenant, Akteur und Rolle kommen nur aus
// der Sitzung; die strict Bodies kennen diese Felder nicht, ein mitgeschicktes ist 400. Der Kern prueft die Rolle
// selbst; das Gate hier erspart die Transaktion. Fremdes ist per RLS unsichtbar → 404, eine ungueltige ID
// antwortet genauso, damit die Route kein Orakel fuer ID-Formen ist. Gelesen wird ueber `GET /menu`.

export interface OwnerMenuRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene Instanz: Die Pflege nimmt der Annahme kein Budget.
  readonly throttle: KeyedThrottle;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const ItemIdSchema = CreateMenuItemIngredientInputSchema.shape.item_id;
const IngredientIdSchema = ArchiveMenuItemIngredientInputSchema.shape.ingredient_id;
const OptionIdSchema = MenuOptionActionInputSchema.shape.option_id;

export const ownerMenuRoutes: FastifyPluginAsync<OwnerMenuRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Nach dem Gate gezaehlt, je Geraet, je Tenant und global: Abgewiesene kosten dem Inhaber kein Budget.
  app.addHook(
    'preHandler',
    throttlePreHandler(
      opts.throttle,
      (request) => {
        const auth = authOf(request);
        return { tenantId: auth.tenantId, deviceId: auth.deviceId };
      },
      opts.deps.now,
      'throttle.owner_menu',
    ),
  );

  app.post<IdParams>('/menu/items/:id/ingredients', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      createMenuItemIngredient(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/ingredients/:id', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const ingredientId = IngredientIdSchema.safeParse(request.params.id);
    if (!ingredientId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      updateMenuItemIngredient(
        tx,
        { ...body, ingredient_id: ingredientId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/ingredients/:id/archive', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ArchiveMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const ingredientId = IngredientIdSchema.safeParse(request.params.id);
    if (!ingredientId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      archiveMenuItemIngredient(
        tx,
        { ...body, ingredient_id: ingredientId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
  app.post<IdParams>('/menu/items/:id/options', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuOptionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      createMenuOption(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/options/:id/prices', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ChangeMenuOptionPricesBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const optionId = OptionIdSchema.safeParse(request.params.id);
    if (!optionId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      changeMenuOptionPrices(
        tx,
        { ...body, option_id: optionId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  for (const [way, command] of [
    ['archive', archiveMenuOption],
    ['restore', restoreMenuOption],
  ] as const) {
    app.post<IdParams>(`/menu/options/:id/${way}`, async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(MenuOptionActionBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const optionId = OptionIdSchema.safeParse(request.params.id);
      if (!optionId.success) return reply.code(404).send({ error: 'not_found' });
      const result = await withTenant(auth.tenantId, (tx) =>
        command(
          tx,
          { ...body, option_id: optionId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
      );
      await sendOutcome(reply, result);
      return reply;
    });
  }
};
