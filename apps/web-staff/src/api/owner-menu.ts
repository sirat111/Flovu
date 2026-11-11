import {
  CopyMenuChoiceGroupsResponseSchema,
  CreateMenuChoiceGroupResponseSchema,
  CreateMenuChoiceResponseSchema,
  MenuChoiceCommandResponseSchema,
  type CopyMenuChoiceGroupsBody,
  type CreateMenuChoiceBody,
  type CreateMenuChoiceGroupBody,
  type UpdateMenuChoiceBody,
  CreateCategorySizeResponseSchema,
  CreateMenuCategoryResponseSchema,
  CreateMenuItemIngredientResponseSchema,
  CreateMenuItemResponseSchema,
  CreateMenuOptionResponseSchema,
  MenuConflictResponseSchema,
  MenuCategoryCommandResponseSchema,
  MenuItemCommandResponseSchema,
  MenuItemIngredientCommandResponseSchema,
  MenuMaintenanceSchema,
  MenuOptionCommandResponseSchema,
  MenuSizeCommandResponseSchema,
  SetMenuItemSizePriceResponseSchema,
  type ChangeMenuItemDetailsBody,
  type ChangeMenuItemLegalBody,
  type ChangeMenuItemPricesBody,
  type ChangeMenuOptionPricesBody,
  type CreateCategorySizeBody,
  type CreateMenuCategoryBody,
  type SetMenuItemSinglePriceBody,
  type SetMenuItemSizePriceBody,
  type CreateMenuItemBody,
  type CreateMenuItemIngredientBody,
  type CreateMenuOptionBody,
  type MenuMaintenance,
  type UpdateMenuItemIngredientBody,
} from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import {
  DEFAULT_TIMEOUT_MS,
  readParsed,
  retryAfterSecondsOf,
  timedRequest,
  type TransportFailure,
} from './http';
import { createNewOrderApi, type GetMenuResult } from './new-order';

// Kartenpflege des Inhabers (FA-12, ADR 0049 Punkt 8). Gelesen wird dieselbe Karte wie in der Annahme, dazu die
// Pflege-Lesung (alle Kategorien, von der Karte Genommenes); geschrieben je Gericht, Zutat, Extra, Kategorie oder Wahlgruppe einzeln. Same-origin
// `fetch` mit Zeitlimit, jede Antwort an der Grenze geprüft, nichts wird geworfen.
//
// `unclear` heißt: Ob es gespeichert ist, ist offen (Netz, Zeitlimit, 5xx, unverständliche Antwort). Wiederholen ist
// ungefährlich: Ein Gericht oder Extra wird mit demselben Schlüssel angelegt und kommt dann nur einmal; eine Zutat
// scheitert an `name_taken`; Ändern, „momentan aus“, Von-der-Karte-nehmen und Wiederherstellen melden `changed: false`.

type Rejection =
  | { readonly status: 'name_taken' }
  | { readonly status: 'price_missing' }
  | { readonly status: 'item_number_taken' }
  // Der Schlüssel gehört schon zu einer anderen Änderung: Es wurde nichts geschrieben, ein neuer Schlüssel hilft.
  | { readonly status: 'idempotency_key_reused' }
  // Die bestätigte Warnung zeigte einen anderen Stand als den gespeicherten: Es wurde nichts geschrieben. Beim Umhängen
  // eines Gerichts (ADR 0054 Nachtrag) nennt der Server dazu die Preise, die nach heutigem Stand wegfielen.
  | { readonly status: 'confirmation_stale'; readonly droppedVariantIds?: readonly string[] }
  // Die Kategorie hat noch Gerichte, auch von der Karte genommene: Es wurde nichts entfernt.
  | { readonly status: 'category_not_empty' }
  // Groessen (ADR 0054): zu viele in der Kategorie, Gericht mit Einheitspreis, letzter Preis eines Gerichts, Gericht mit
  // Groessenpreisen in eine andere Kategorie.
  | { readonly status: 'too_many_sizes' }
  | { readonly status: 'has_single_price' }
  | { readonly status: 'last_price' }
  | { readonly status: 'sizes_differ' }
  // Diese Gerichte auf der Karte haetten danach keinen Preis mehr.
  | { readonly status: 'would_leave_item_without_price'; readonly itemIds: readonly string[] }
  // Pflicht-Auswahl (ADR 0055): zu viele Gruppen bzw. Optionen, die letzte Option einer Gruppe, „Übernehmen von“ einem
  // Gericht ohne Gruppe.
  | { readonly status: 'too_many_groups' }
  | { readonly status: 'too_many_choices' }
  | { readonly status: 'last_choice' }
  | { readonly status: 'nothing_to_copy' }
  // Bepreisen und Umwandeln (ADR 0054 Nachtrag): Das Gericht hat schon einen Preis bzw. keinen Einheitspreis mehr.
  | { readonly status: 'has_price' }
  | { readonly status: 'no_single_price' }
  | { readonly status: 'not_found' }
  | { readonly status: 'forbidden' }
  | { readonly status: 'invalid' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'rate_limited'; readonly retryAfterSeconds: number }
  | { readonly status: 'unclear' };

export type CreateIngredientOutcome =
  { readonly status: 'ok'; readonly ingredientId: string } | Rejection;

export type IngredientCommandOutcome =
  { readonly status: 'ok'; readonly changed: boolean } | Rejection;

// Für Gericht und Zutat dieselbe Form.
export type ItemCommandOutcome = IngredientCommandOutcome;

export type CreateItemOutcome = { readonly status: 'ok'; readonly itemId: string } | Rejection;

export type CreateOptionOutcome = { readonly status: 'ok'; readonly optionId: string } | Rejection;

// Preise, Entfernen und Wiederherstellen eines Extras.
export type OptionCommandOutcome = IngredientCommandOutcome;

export type CreateCategoryOutcome =
  { readonly status: 'ok'; readonly categoryId: string } | Rejection;

// Umbenennen, Verschieben und Entfernen einer Kategorie.
export type CategoryCommandOutcome = IngredientCommandOutcome;

export type CreateSizeOutcome = { readonly status: 'ok'; readonly sizeId: string } | Rejection;

// Umbenennen, Verschieben und Entfernen einer Groesse, Preis je Groesse entfernen.
export type SizeCommandOutcome = IngredientCommandOutcome;

// Preis je Groesse setzen: dazu die ID des Preises.
export type SetSizePriceOutcome =
  { readonly status: 'ok'; readonly changed: boolean; readonly variantId: string } | Rejection;

export type CreateChoiceGroupOutcome =
  { readonly status: 'ok'; readonly groupId: string } | Rejection;

export type CreateChoiceOutcome = { readonly status: 'ok'; readonly choiceId: string } | Rejection;

export type CopyChoiceGroupsOutcome =
  { readonly status: 'ok'; readonly groupIds: readonly string[] } | Rejection;

// Umbenennen und Entfernen einer Gruppe, Ändern und Entfernen einer Option.
export type ChoiceCommandOutcome = IngredientCommandOutcome;

export type MaintenanceResult =
  | { readonly status: 'ok'; readonly maintenance: MenuMaintenance }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OwnerMenuApi {
  getMenu(): Promise<GetMenuResult>;
  getMaintenance(): Promise<MaintenanceResult>;
  createItem(body: CreateMenuItemBody): Promise<CreateItemOutcome>;
  changePrices(itemId: string, body: ChangeMenuItemPricesBody): Promise<ItemCommandOutcome>;
  changeDetails(itemId: string, body: ChangeMenuItemDetailsBody): Promise<ItemCommandOutcome>;
  changeLegal(itemId: string, body: ChangeMenuItemLegalBody): Promise<ItemCommandOutcome>;
  setAvailability(itemId: string, available: boolean): Promise<ItemCommandOutcome>;
  archiveItem(itemId: string): Promise<ItemCommandOutcome>;
  restoreItem(itemId: string): Promise<ItemCommandOutcome>;
  createIngredient(
    itemId: string,
    body: CreateMenuItemIngredientBody,
  ): Promise<CreateIngredientOutcome>;
  updateIngredient(
    ingredientId: string,
    body: UpdateMenuItemIngredientBody,
  ): Promise<IngredientCommandOutcome>;
  archiveIngredient(ingredientId: string): Promise<IngredientCommandOutcome>;
  createOption(itemId: string, body: CreateMenuOptionBody): Promise<CreateOptionOutcome>;
  changeOptionPrices(
    optionId: string,
    body: ChangeMenuOptionPricesBody,
  ): Promise<OptionCommandOutcome>;
  archiveOption(optionId: string): Promise<OptionCommandOutcome>;
  restoreOption(optionId: string): Promise<OptionCommandOutcome>;
  createCategory(body: CreateMenuCategoryBody): Promise<CreateCategoryOutcome>;
  renameCategory(categoryId: string, name: string): Promise<CategoryCommandOutcome>;
  // `position`: der Platz ab 0, an dem die Kategorie danach steht.
  moveCategory(categoryId: string, position: number): Promise<CategoryCommandOutcome>;
  removeCategory(categoryId: string): Promise<CategoryCommandOutcome>;
  createSize(categoryId: string, body: CreateCategorySizeBody): Promise<CreateSizeOutcome>;
  renameSize(sizeId: string, name: string): Promise<SizeCommandOutcome>;
  moveSize(sizeId: string, position: number): Promise<SizeCommandOutcome>;
  removeSize(sizeId: string): Promise<SizeCommandOutcome>;
  setSizePrice(itemId: string, body: SetMenuItemSizePriceBody): Promise<SetSizePriceOutcome>;
  removeSizePrice(itemId: string, sizeId: string): Promise<SizeCommandOutcome>;
  createChoiceGroup(
    itemId: string,
    body: CreateMenuChoiceGroupBody,
  ): Promise<CreateChoiceGroupOutcome>;
  renameChoiceGroup(groupId: string, name: string): Promise<ChoiceCommandOutcome>;
  removeChoiceGroup(groupId: string): Promise<ChoiceCommandOutcome>;
  createChoice(groupId: string, body: CreateMenuChoiceBody): Promise<CreateChoiceOutcome>;
  updateChoice(choiceId: string, body: UpdateMenuChoiceBody): Promise<ChoiceCommandOutcome>;
  removeChoice(choiceId: string): Promise<ChoiceCommandOutcome>;
  copyChoiceGroups(
    itemId: string,
    body: CopyMenuChoiceGroupsBody,
  ): Promise<CopyChoiceGroupsOutcome>;
  // Der Einheitspreis wird Preis dieser Größe der eigenen Kategorie.
  assignPriceSize(itemId: string, sizeId: string): Promise<ItemCommandOutcome>;
  // Einheitspreis für ein abgenommenes Gericht ohne Preis, mit den Aufpreisen seiner aktiven Extras.
  setSinglePrice(itemId: string, body: SetMenuItemSinglePriceBody): Promise<SetSizePriceOutcome>;
}

const API_BASE = '/api';
const UNCLEAR = { status: 'unclear' } as const;
const FAILED = { status: 'failed' } as const;
// Ablehnungen, die eine Form der Eingabe betreffen; jede andere ist für die Seite nicht sicher deutbar.
const KNOWN_CONFLICTS = [
  'name_taken',
  'price_missing',
  'item_number_taken',
  'idempotency_key_reused',
  'confirmation_stale',
  'category_not_empty',
  'too_many_sizes',
  'has_single_price',
  'last_price',
  'sizes_differ',
  'too_many_groups',
  'too_many_choices',
  'last_choice',
  'nothing_to_copy',
  'has_price',
  'no_single_price',
] as const;

function isTransportFailure(result: { readonly status: string }): result is TransportFailure {
  return result.status === 'network' || result.status === 'timeout' || result.status === 'error';
}

async function rejectionOf(res: Response): Promise<Rejection> {
  switch (res.status) {
    case 400:
      return { status: 'invalid' };
    case 401:
      return { status: 'session_expired' };
    case 403:
      return { status: 'forbidden' };
    case 404:
      return { status: 'not_found' };
    case 409: {
      const body = await readParsed(res, MenuConflictResponseSchema);
      if (body?.error === 'would_leave_item_without_price' && body.item_ids !== undefined) {
        return { status: body.error, itemIds: body.item_ids };
      }
      if (body?.error === 'confirmation_stale' && body.dropped_variant_ids !== undefined) {
        return { status: body.error, droppedVariantIds: body.dropped_variant_ids };
      }
      const known = KNOWN_CONFLICTS.find((code) => code === body?.error);
      return known === undefined ? UNCLEAR : { status: known };
    }
    case 429:
      return { status: 'rate_limited', retryAfterSeconds: retryAfterSecondsOf(res) };
    default:
      return UNCLEAR;
  }
}

export function createOwnerMenuApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): OwnerMenuApi {
  async function post<T extends { readonly status: string }>(
    path: string,
    body: unknown,
    handle: (res: Response) => Promise<T | Rejection>,
  ): Promise<T | Rejection> {
    const result = await timedRequest(
      fetchImpl,
      `${API_BASE}${path}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeoutMs,
      handle,
      undefined,
      transport,
    );
    // Netz, Zeitlimit und Lesefehler lassen den Ausgang offen.
    return isTransportFailure(result) ? UNCLEAR : result;
  }

  async function command(path: string, body: unknown): Promise<IngredientCommandOutcome> {
    return post<IngredientCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuItemIngredientCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  const item = (itemId: string, way: string) => `/menu/items/${encodeURIComponent(itemId)}/${way}`;

  async function itemCommand(path: string, body: unknown): Promise<ItemCommandOutcome> {
    return post<ItemCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuItemCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  const option = (optionId: string, way: string) =>
    `/menu/options/${encodeURIComponent(optionId)}/${way}`;

  async function optionCommand(path: string, body: unknown): Promise<OptionCommandOutcome> {
    return post<OptionCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuOptionCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  const category = (categoryId: string, way: string) =>
    `/menu/categories/${encodeURIComponent(categoryId)}/${way}`;

  async function categoryCommand(path: string, body: unknown): Promise<CategoryCommandOutcome> {
    return post<CategoryCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuCategoryCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  async function sizeCommand(path: string, body: unknown): Promise<SizeCommandOutcome> {
    return post<SizeCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuSizeCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  async function choiceCommand(path: string, body: unknown): Promise<ChoiceCommandOutcome> {
    return post<ChoiceCommandOutcome>(path, body, async (res) => {
      if (res.status !== 200) return rejectionOf(res);
      const parsed = await readParsed(res, MenuChoiceCommandResponseSchema);
      return parsed === undefined ? UNCLEAR : { status: 'ok', changed: parsed.changed };
    });
  }

  const choiceGroup = (groupId: string, way: string) =>
    `/menu/choice-groups/${encodeURIComponent(groupId)}/${way}`;

  return {
    getMenu: createNewOrderApi(fetchImpl, timeoutMs, Date.now, transport).getMenu,

    async getMaintenance() {
      const result = await timedRequest(
        fetchImpl,
        `${API_BASE}/menu/maintenance`,
        { method: 'GET', credentials: 'same-origin', redirect: 'error' },
        timeoutMs,
        async (res): Promise<MaintenanceResult> => {
          if (res.status === 401) return { status: 'session_expired' };
          if (res.status !== 200) return FAILED;
          const maintenance = await readParsed(res, MenuMaintenanceSchema);
          return maintenance === undefined ? FAILED : { status: 'ok', maintenance };
        },
        undefined,
        transport,
      );
      return isTransportFailure(result) ? FAILED : result;
    },

    createItem(body) {
      return post<CreateItemOutcome>('/menu/items', body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateMenuItemResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', itemId: parsed.itemId };
      });
    },

    changePrices(itemId, body) {
      return itemCommand(item(itemId, 'prices'), body);
    },

    changeDetails(itemId, body) {
      return itemCommand(item(itemId, 'details'), body);
    },

    changeLegal(itemId, body) {
      return itemCommand(item(itemId, 'legal'), body);
    },

    setAvailability(itemId, available) {
      return itemCommand(item(itemId, 'availability'), { available });
    },

    archiveItem(itemId) {
      return itemCommand(item(itemId, 'archive'), {});
    },

    restoreItem(itemId) {
      return itemCommand(item(itemId, 'restore'), {});
    },

    createIngredient(itemId, body) {
      return post<CreateIngredientOutcome>(
        `/menu/items/${encodeURIComponent(itemId)}/ingredients`,
        body,
        async (res) => {
          if (res.status !== 201) return rejectionOf(res);
          const parsed = await readParsed(res, CreateMenuItemIngredientResponseSchema);
          return parsed === undefined
            ? UNCLEAR
            : { status: 'ok', ingredientId: parsed.ingredientId };
        },
      );
    },

    updateIngredient(ingredientId, body) {
      return command(`/menu/ingredients/${encodeURIComponent(ingredientId)}`, body);
    },

    archiveIngredient(ingredientId) {
      return command(`/menu/ingredients/${encodeURIComponent(ingredientId)}/archive`, {});
    },

    createOption(itemId, body) {
      return post<CreateOptionOutcome>(item(itemId, 'options'), body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateMenuOptionResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', optionId: parsed.optionId };
      });
    },

    changeOptionPrices(optionId, body) {
      return optionCommand(option(optionId, 'prices'), body);
    },

    archiveOption(optionId) {
      return optionCommand(option(optionId, 'archive'), {});
    },

    restoreOption(optionId) {
      return optionCommand(option(optionId, 'restore'), {});
    },

    createCategory(body) {
      return post<CreateCategoryOutcome>('/menu/categories', body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateMenuCategoryResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', categoryId: parsed.categoryId };
      });
    },

    renameCategory(categoryId, name) {
      return categoryCommand(category(categoryId, 'name'), { name });
    },

    moveCategory(categoryId, position) {
      return categoryCommand(category(categoryId, 'position'), { position });
    },

    removeCategory(categoryId) {
      return categoryCommand(category(categoryId, 'archive'), {});
    },

    createSize(categoryId, body) {
      return post<CreateSizeOutcome>(category(categoryId, 'sizes'), body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateCategorySizeResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', sizeId: parsed.sizeId };
      });
    },

    renameSize(sizeId, name) {
      return sizeCommand(`/menu/sizes/${encodeURIComponent(sizeId)}/name`, { name });
    },

    moveSize(sizeId, position) {
      return sizeCommand(`/menu/sizes/${encodeURIComponent(sizeId)}/position`, { position });
    },

    removeSize(sizeId) {
      return sizeCommand(`/menu/sizes/${encodeURIComponent(sizeId)}/archive`, {});
    },

    setSizePrice(itemId, body) {
      return post<SetSizePriceOutcome>(item(itemId, 'size-price'), body, async (res) => {
        if (res.status !== 200) return rejectionOf(res);
        const parsed = await readParsed(res, SetMenuItemSizePriceResponseSchema);
        return parsed === undefined
          ? UNCLEAR
          : { status: 'ok', changed: parsed.changed, variantId: parsed.variantId };
      });
    },

    removeSizePrice(itemId, sizeId) {
      return sizeCommand(item(itemId, 'size-price/remove'), { size_id: sizeId });
    },

    createChoiceGroup(itemId, body) {
      return post<CreateChoiceGroupOutcome>(item(itemId, 'choice-groups'), body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateMenuChoiceGroupResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', groupId: parsed.groupId };
      });
    },

    renameChoiceGroup(groupId, name) {
      return choiceCommand(choiceGroup(groupId, 'name'), { name });
    },

    removeChoiceGroup(groupId) {
      return choiceCommand(choiceGroup(groupId, 'archive'), {});
    },

    createChoice(groupId, body) {
      return post<CreateChoiceOutcome>(choiceGroup(groupId, 'choices'), body, async (res) => {
        if (res.status !== 201) return rejectionOf(res);
        const parsed = await readParsed(res, CreateMenuChoiceResponseSchema);
        return parsed === undefined ? UNCLEAR : { status: 'ok', choiceId: parsed.choiceId };
      });
    },

    updateChoice(choiceId, body) {
      return choiceCommand(`/menu/choices/${encodeURIComponent(choiceId)}`, body);
    },

    removeChoice(choiceId) {
      return choiceCommand(`/menu/choices/${encodeURIComponent(choiceId)}/archive`, {});
    },

    copyChoiceGroups(itemId, body) {
      return post<CopyChoiceGroupsOutcome>(
        item(itemId, 'choice-groups/copy'),
        body,
        async (res) => {
          if (res.status !== 200) return rejectionOf(res);
          const parsed = await readParsed(res, CopyMenuChoiceGroupsResponseSchema);
          return parsed === undefined ? UNCLEAR : { status: 'ok', groupIds: parsed.groupIds };
        },
      );
    },

    assignPriceSize(itemId, sizeId) {
      return itemCommand(item(itemId, 'single-price/size'), { size_id: sizeId });
    },

    setSinglePrice(itemId, body) {
      return post<SetSizePriceOutcome>(item(itemId, 'single-price'), body, async (res) => {
        if (res.status !== 200) return rejectionOf(res);
        const parsed = await readParsed(res, SetMenuItemSizePriceResponseSchema);
        return parsed === undefined
          ? UNCLEAR
          : { status: 'ok', changed: parsed.changed, variantId: parsed.variantId };
      });
    },
  };
}
