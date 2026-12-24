import type { FastifyPluginAsync } from 'fastify';
import {
  archiveMenuChoice,
  archiveMenuChoiceGroup,
  copyMenuChoiceGroups,
  createMenuChoice,
  createMenuChoiceGroup,
  renameMenuChoiceGroup,
  updateMenuChoice,
  archiveMenuItemIngredient,
  archiveMenuOption,
  changeMenuOptionPrices,
  createCategorySize,
  createMenuCategory,
  createMenuItemIngredient,
  createMenuOption,
  moveCategorySize,
  moveMenuCategory,
  removeCategorySize,
  removeMenuCategory,
  removeMenuItemSizePrice,
  renameCategorySize,
  renameMenuCategory,
  setMenuItemSizePrice,
  restoreMenuOption,
  updateMenuItemIngredient,
} from '@fluvo/core';
import {
  ArchiveMenuItemIngredientBodySchema,
  ArchiveMenuItemIngredientInputSchema,
  ChangeMenuOptionPricesBodySchema,
  CategorySizeActionBodySchema,
  CategorySizeActionInputSchema,
  CreateCategorySizeBodySchema,
  CreateMenuCategoryBodySchema,
  CreateMenuItemIngredientBodySchema,
  CreateMenuItemIngredientInputSchema,
  CreateMenuOptionBodySchema,
  MenuCategoryActionBodySchema,
  MenuCategoryActionInputSchema,
  MenuOptionActionBodySchema,
  MenuOptionActionInputSchema,
  MoveCategorySizeBodySchema,
  MoveMenuCategoryBodySchema,
  RemoveMenuItemSizePriceBodySchema,
  RenameCategorySizeBodySchema,
  RenameMenuCategoryBodySchema,
  SetMenuItemSizePriceBodySchema,
  UpdateMenuItemIngredientBodySchema,
  CopyMenuChoiceGroupsBodySchema,
  CreateMenuChoiceBodySchema,
  CreateMenuChoiceGroupBodySchema,
  MenuChoiceActionBodySchema,
  MenuChoiceActionInputSchema,
  MenuChoiceGroupActionBodySchema,
  MenuChoiceGroupActionInputSchema,
  RenameMenuChoiceGroupBodySchema,
  UpdateMenuChoiceBodySchema,
  CopyMenuChoiceGroupsResponseSchema,
  CreateCategorySizeResponseSchema,
  CreateMenuCategoryResponseSchema,
  CreateMenuChoiceGroupResponseSchema,
  CreateMenuChoiceResponseSchema,
  CreateMenuItemIngredientResponseSchema,
  CreateMenuOptionResponseSchema,
  MenuCategoryCommandResponseSchema,
  MenuChoiceCommandResponseSchema,
  MenuItemIngredientCommandResponseSchema,
  MenuOptionCommandResponseSchema,
  MenuSizeCommandResponseSchema,
  SetMenuItemSizePriceResponseSchema,
  SizeLeavesItemWithoutPriceSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

const OPERATOR_MAY = operatorMay('menu');

// Antwort-Schemas je Befehl: zuerst das des Erfolgs, dann die der Ablehnungen mit Einzelheiten.
const CREATE_MENU_ITEM_INGREDIENT = [CreateMenuItemIngredientResponseSchema] as const;
const MENU_ITEM_INGREDIENT_COMMAND = [MenuItemIngredientCommandResponseSchema] as const;
const MENU_SIZE_COMMAND_OR_REFUSED = [
  MenuSizeCommandResponseSchema,
  SizeLeavesItemWithoutPriceSchema,
] as const;
const SET_MENU_ITEM_SIZE_PRICE = [SetMenuItemSizePriceResponseSchema] as const;
const CREATE_MENU_CHOICE_GROUP = [CreateMenuChoiceGroupResponseSchema] as const;
const COPY_MENU_CHOICE_GROUPS = [CopyMenuChoiceGroupsResponseSchema] as const;

// Zutaten, Extras, Kategorien und ihre Groessen (ADR 0054), Wahlgruppen (ADR 0055) im Inhaberbereich (ADR 0049 Punkt 8, ADR 0050 Punkt 5, FA-12). Tenant, Akteur und Rolle kommen nur aus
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
const SizeIdSchema = CategorySizeActionInputSchema.shape.size_id;
const ChoiceGroupIdSchema = MenuChoiceGroupActionInputSchema.shape.group_id;
const ChoiceIdSchema = MenuChoiceActionInputSchema.shape.choice_id;

export const ownerMenuRoutes: FastifyPluginAsync<OwnerMenuRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Nach dem Gate gezaehlt, je Geraet, je Tenant und global: Abgewiesene kosten dem Inhaber kein Budget.
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.owner_menu'),
  );

  app.post<IdParams>('/menu/items/:id/ingredients', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, CREATE_MENU_ITEM_INGREDIENT, (tx) =>
      createMenuItemIngredient(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/ingredients/:id', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const ingredientId = IngredientIdSchema.safeParse(request.params.id);
    if (!ingredientId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_ITEM_INGREDIENT_COMMAND, (tx) =>
      updateMenuItemIngredient(
        tx,
        { ...body, ingredient_id: ingredientId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/ingredients/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ArchiveMenuItemIngredientBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const ingredientId = IngredientIdSchema.safeParse(request.params.id);
    if (!ingredientId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_ITEM_INGREDIENT_COMMAND, (tx) =>
      archiveMenuItemIngredient(
        tx,
        { ...body, ingredient_id: ingredientId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
  app.post<IdParams>('/menu/items/:id/options', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuOptionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [CreateMenuOptionResponseSchema], (tx) =>
      createMenuOption(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/options/:id/prices', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ChangeMenuOptionPricesBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const optionId = OptionIdSchema.safeParse(request.params.id);
    if (!optionId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuOptionCommandResponseSchema], (tx) =>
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
    app.post<IdParams>(`/menu/options/:id/${way}`, OPERATOR_MAY, async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(MenuOptionActionBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const optionId = OptionIdSchema.safeParse(request.params.id);
      if (!optionId.success) return reply.code(404).send({ error: 'not_found' });
      const result = await commandInTenant(auth.tenantId, [MenuOptionCommandResponseSchema], (tx) =>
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

  app.post('/menu/categories', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [CreateMenuCategoryResponseSchema], (tx) =>
      createMenuCategory(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/categories/:id/name', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RenameMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuCategoryCommandResponseSchema], (tx) =>
      renameMenuCategory(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/categories/:id/position', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MoveMenuCategoryBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuCategoryCommandResponseSchema], (tx) =>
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
  app.post<IdParams>('/menu/categories/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuCategoryActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuCategoryCommandResponseSchema], (tx) =>
      removeMenuCategory(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Groessen einer Kategorie (ADR 0054).
  app.post<IdParams>('/menu/categories/:id/sizes', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateCategorySizeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const categoryId = CategoryIdSchema.safeParse(request.params.id);
    if (!categoryId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [CreateCategorySizeResponseSchema], (tx) =>
      createCategorySize(
        tx,
        { ...body, category_id: categoryId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/sizes/:id/name', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RenameCategorySizeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const sizeId = SizeIdSchema.safeParse(request.params.id);
    if (!sizeId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_SIZE_COMMAND_OR_REFUSED, (tx) =>
      renameCategorySize(
        tx,
        { ...body, size_id: sizeId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/sizes/:id/position', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MoveCategorySizeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const sizeId = SizeIdSchema.safeParse(request.params.id);
    if (!sizeId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_SIZE_COMMAND_OR_REFUSED, (tx) =>
      moveCategorySize(
        tx,
        { ...body, size_id: sizeId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Entfernen heisst archivieren, mit den Preisen dieser Groesse; liesse es ein Gericht auf der Karte ohne Preis, 409
  // `would_leave_item_without_price` mit den IDs der Gerichte.
  app.post<IdParams>('/menu/sizes/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CategorySizeActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const sizeId = SizeIdSchema.safeParse(request.params.id);
    if (!sizeId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, MENU_SIZE_COMMAND_OR_REFUSED, (tx) =>
      removeCategorySize(
        tx,
        { ...body, size_id: sizeId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Preis eines Gerichts in einer Groesse seiner Kategorie, mit den Aufpreisen der Extras fuer eine neue Groesse.
  app.post<IdParams>('/menu/items/:id/size-price', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetMenuItemSizePriceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, SET_MENU_ITEM_SIZE_PRICE, (tx) =>
      setMenuItemSizePrice(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/items/:id/size-price/remove', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RemoveMenuItemSizePriceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuSizeCommandResponseSchema], (tx) =>
      removeMenuItemSizePrice(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
  // Pflicht-Auswahl am Gericht (ADR 0055): Gruppe mit ihren Optionen anlegen, umbenennen und entfernen.
  app.post<IdParams>('/menu/items/:id/choice-groups', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuChoiceGroupBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, CREATE_MENU_CHOICE_GROUP, (tx) =>
      createMenuChoiceGroup(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  // „Übernehmen von“: Kopie der aktiven Gruppen eines anderen Gerichts, ganz oder gar nicht.
  app.post<IdParams>('/menu/items/:id/choice-groups/copy', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CopyMenuChoiceGroupsBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const itemId = ItemIdSchema.safeParse(request.params.id);
    if (!itemId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, COPY_MENU_CHOICE_GROUPS, (tx) =>
      copyMenuChoiceGroups(
        tx,
        { ...body, item_id: itemId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/choice-groups/:id/name', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RenameMenuChoiceGroupBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const groupId = ChoiceGroupIdSchema.safeParse(request.params.id);
    if (!groupId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuChoiceCommandResponseSchema], (tx) =>
      renameMenuChoiceGroup(
        tx,
        { ...body, group_id: groupId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/choice-groups/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuChoiceGroupActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const groupId = ChoiceGroupIdSchema.safeParse(request.params.id);
    if (!groupId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuChoiceCommandResponseSchema], (tx) =>
      archiveMenuChoiceGroup(
        tx,
        { ...body, group_id: groupId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Optionen einer Gruppe: anlegen, Name und Aufpreis aendern, entfernen. Die letzte aktive Option bleibt: 409
  // `last_choice`.
  app.post<IdParams>('/menu/choice-groups/:id/choices', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateMenuChoiceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const groupId = ChoiceGroupIdSchema.safeParse(request.params.id);
    if (!groupId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [CreateMenuChoiceResponseSchema], (tx) =>
      createMenuChoice(
        tx,
        { ...body, group_id: groupId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/menu/choices/:id', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateMenuChoiceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const choiceId = ChoiceIdSchema.safeParse(request.params.id);
    if (!choiceId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuChoiceCommandResponseSchema], (tx) =>
      updateMenuChoice(
        tx,
        { ...body, choice_id: choiceId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/menu/choices/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(MenuChoiceActionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const choiceId = ChoiceIdSchema.safeParse(request.params.id);
    if (!choiceId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [MenuChoiceCommandResponseSchema], (tx) =>
      archiveMenuChoice(
        tx,
        { ...body, choice_id: choiceId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
