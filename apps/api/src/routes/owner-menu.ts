import type { FastifyPluginAsync } from 'fastify';
import {
  archiveMenuItemIngredient,
  archiveMenuOption,
  changeMenuOptionPrices,
  createMenuCategory,
  createMenuItemIngredient,
  createMenuOption,
  moveMenuCategory,
  removeMenuCategory,
  renameMenuCategory,
  restoreMenuOption,
  updateMenuItemIngredient,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ArchiveMenuItemIngredientBodySchema,
  ArchiveMenuItemIngredientInputSchema,
  ChangeMenuOptionPricesBodySchema,
  CreateMenuCategoryBodySchema,
  CreateMenuItemIngredientBodySchema,
  CreateMenuItemIngredientInputSchema,
  CreateMenuOptionBodySchema,
  MenuCategoryActionBodySchema,
  MenuCategoryActionInputSchema,
  MenuOptionActionBodySchema,
  MenuOptionActionInputSchema,
  MoveMenuCategoryBodySchema,
  RenameMenuCategoryBodySchema,
  UpdateMenuItemIngredientBodySchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Zutaten, Extras und Kategorien im Inhaberbereich (ADR 0049 Punkt 8, ADR 0050 Punkt 5, FA-12). Tenant, Akteur und Rolle kommen nur aus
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
const CategoryIdSchema = MenuCategoryActionInputSchema.shape.category_id;

export const ownerMenuRoutes: FastifyPluginAsync<OwnerMenuRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Nach dem Gate gezaehlt, je Geraet, je Tenant und global: Abgewiesene kosten dem Inhaber kein Budget.
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.owner_menu'),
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

  app.post('/menu/categories', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      createMenuCategory(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/categories/:id/name', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RenameMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      renameMenuCategory(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/categories/:id/position', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MoveMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      moveMenuCategory(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Entfernen heisst archivieren; mit Gerichten darin 409 `category_not_empty`.
  app.post<IdParams>('/menu/categories/:id/archive', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuCategoryActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      removeMenuCategory(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
