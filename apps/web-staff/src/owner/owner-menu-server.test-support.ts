import { OrderingMenuSchema, type MenuMaintenance, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { MaintenanceResult, OwnerMenuApi } from '../api/owner-menu';
import {
  CATEGORIES,
  DISHES,
  id,
  plain,
  type Category,
  type Dish,
  type Group,
  type Option,
  type Variant,
} from './owner-menu-data.test-support';

// Ein Server im Speicher für die Seite „Speisekarte“: Er nimmt an, lehnt ab (403), meldet einen beendeten Zugriff (401)
// oder antwortet unklar, und er zählt jede Anfrage. Angenommenes ändert seinen Stand wie beim echten Server.

// Was der Server auf eine ändernde Anfrage sagt; `ok` ändert seinen Stand.
export type Answer = 'ok' | 'forbidden' | 'session_expired' | 'unclear';

export type WriteName = Exclude<keyof OwnerMenuApi, 'getMenu' | 'getMaintenance'>;

export interface MenuServer {
  readonly api: OwnerMenuApi;
  // Ändernde Anfragen in ihrer Reihenfolge, mit Body (sofern einer geht).
  readonly sent: WriteName[];
  readonly bodies: { readonly name: WriteName; readonly body: unknown }[];
  readonly reads: { menu: number; maintenance: number };
}

// `answers`: je ändernder Anfrage eine Antwort der Reihe nach; danach gilt `answer`. Nach einem 401 antworten auch die
// Lesungen mit 401, wie der Server ohne Sitzung.
export function menuServer(
  options: { readonly answer?: Answer; readonly answers?: readonly Answer[] } = {},
): MenuServer {
  let dishes: Dish[] = DISHES.map((d) => ({ ...d }));
  let categories: Category[] = CATEGORIES.map((c) => ({ ...c }));
  let expired = false;
  let next = 100;
  const queue = [...(options.answers ?? [])];
  const fresh = () => id('7', next++);
  const sent: WriteName[] = [];
  const bodies: { name: WriteName; body: unknown }[] = [];
  const reads = { menu: 0, maintenance: 0 };

  const sizeName = (dish: Dish, v: Variant) =>
    v.size === null
      ? 'Standard'
      : (categories.find((c) => c.id === dish.category)?.sizes.find((s) => s.id === v.size)?.name ??
        '?');
  const variantsOf = (dish: Dish) =>
    dish.variants.map((v) => ({ id: v.id, name: sizeName(dish, v), price_cents: v.price_cents }));
  const change = (dishId: string, f: (d: Dish) => Dish) => {
    dishes = dishes.map((d) => (d.id === dishId ? f(d) : d));
  };
  const changeOption = (optionId: string, f: (o: Option) => Option) => {
    dishes = dishes.map((d) => ({
      ...d,
      options: d.options.map((o) => (o.id === optionId ? f(o) : o)),
    }));
  };
  const changeGroups = (f: (groups: readonly Group[]) => readonly Group[]) => {
    dishes = dishes.map((d) => ({ ...d, groups: f(d.groups) }));
  };
  const changeCategory = (categoryId: string, f: (c: Category) => Category) => {
    categories = categories.map((c) => (c.id === categoryId ? f(c) : c));
  };
  const moveIn = <T extends { readonly id: string }>(
    list: readonly T[],
    itemId: string,
    to: number,
  ) => {
    const moved = list.find((x) => x.id === itemId);
    if (moved === undefined) return [...list];
    const rest = list.filter((x) => x.id !== itemId);
    return [...rest.slice(0, to), moved, ...rest.slice(to)];
  };

  function menu(): OrderingMenu {
    return OrderingMenuSchema.parse({
      categories: categories
        .map((c) => ({
          id: c.id,
          name: c.name,
          items: dishes
            .filter((d) => d.category === c.id && !d.archived)
            .map((d) => ({
              id: d.id,
              name: d.name,
              item_number: d.item_number,
              available: d.available,
              variants: variantsOf(d),
              options: d.options
                .filter((o) => !o.removed)
                .map((o) => ({ id: o.id, name: o.name, surcharges: o.surcharges })),
              ingredients: d.ingredients,
              choice_groups: d.groups,
            })),
        }))
        .filter((c) => c.items.length > 0),
      incomplete: [],
    });
  }

  function maintenance(): MenuMaintenance {
    const live = dishes.filter((d) => !d.archived);
    return {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        item_count: dishes.filter((d) => d.category === c.id).length,
        sizes: c.sizes.map((s) => ({
          ...s,
          priced_items: live.filter((d) => d.variants.some((v) => v.size === s.id)).length,
          sole_items: live.filter((d) => d.variants.length === 1 && d.variants[0]?.size === s.id)
            .length,
        })),
      })),
      archived: dishes
        .filter((d) => d.archived)
        .map((d) => ({
          id: d.id,
          name: d.name,
          item_number: d.item_number,
          category_id: d.category,
          archived_at: '2026-10-01T16:00:00.000Z',
          variants: variantsOf(d),
          options: d.options.filter((o) => !o.removed).map((o) => ({ id: o.id, name: o.name })),
        })),
      items: live.map((d) => ({
        id: d.id,
        tax_rate: d.tax_rate,
        allergens: [...d.allergens],
        removed_options: d.options
          .filter((o) => o.removed)
          .map((o) => ({ id: o.id, name: o.name })),
        sizes: d.variants.flatMap((v) =>
          v.size === null ? [] : [{ variant_id: v.id, size_id: v.size }],
        ),
      })),
    };
  }

  // Eine ändernde Anfrage: zählen, dann annehmen (`apply` ändert den Stand und nennt die Antwort) oder ablehnen.
  function write<T>(name: WriteName, body: unknown, apply: () => T) {
    sent.push(name);
    bodies.push({ name, body });
    const answer = queue.shift() ?? options.answer ?? 'ok';
    if (answer === 'session_expired') expired = true;
    if (answer !== 'ok') return Promise.resolve({ status: answer } as const);
    return Promise.resolve(apply());
  }
  const done = { status: 'ok', changed: true } as const;

  const api: OwnerMenuApi = {
    getMenu: (): Promise<GetMenuResult> => {
      reads.menu += 1;
      return Promise.resolve(
        expired ? { status: 'session_expired' } : { status: 'ok', menu: menu() },
      );
    },
    getMaintenance: (): Promise<MaintenanceResult> => {
      reads.maintenance += 1;
      return Promise.resolve(
        expired ? { status: 'session_expired' } : { status: 'ok', maintenance: maintenance() },
      );
    },
    createItem: (body) =>
      write('createItem', body, () => {
        const itemId = fresh();
        const prices = body.prices ?? [];
        dishes.push({
          ...plain,
          id: itemId,
          name: body.name,
          item_number: body.item_number ?? null,
          category: body.category_id,
          variants:
            prices.length > 0
              ? prices.map((p) => ({ id: fresh(), size: p.size_id, price_cents: p.price_cents }))
              : [{ id: fresh(), size: null, price_cents: body.default_price_cents ?? 0 }],
        });
        return { status: 'ok', itemId } as const;
      }),
    changePrices: (itemId, body) =>
      write('changePrices', body, () => {
        change(itemId, (d) => ({
          ...d,
          variants: d.variants.map((v) => ({
            ...v,
            price_cents:
              body.variant_prices.find((p) => p.variant_id === v.id)?.price_cents ?? v.price_cents,
          })),
        }));
        return done;
      }),
    changeDetails: (itemId, body) =>
      write('changeDetails', body, () => {
        change(itemId, (d) => ({
          ...d,
          name: body.name ?? d.name,
          item_number: body.item_number === undefined ? d.item_number : body.item_number,
          category: body.category_id ?? d.category,
        }));
        return done;
      }),
    changeLegal: (itemId, body) =>
      write('changeLegal', body, () => {
        change(itemId, (d) => ({
          ...d,
          tax_rate: body.tax_rate ?? d.tax_rate,
          allergens: body.allergens ?? d.allergens,
        }));
        return done;
      }),
    setAvailability: (itemId, available) =>
      write('setAvailability', { available }, () => {
        change(itemId, (d) => ({ ...d, available }));
        return done;
      }),
    archiveItem: (itemId) =>
      write('archiveItem', {}, () => {
        change(itemId, (d) => ({ ...d, archived: true }));
        return done;
      }),
    restoreItem: (itemId) =>
      write('restoreItem', {}, () => {
        if (dishes.find((d) => d.id === itemId)?.variants.length === 0) {
          return { status: 'price_missing' } as const;
        }
        change(itemId, (d) => ({ ...d, archived: false }));
        return done;
      }),
    createIngredient: (itemId, body) =>
      write('createIngredient', body, () => {
        const ingredientId = fresh();
        change(itemId, (d) => ({
          ...d,
          ingredients: [
            ...d.ingredients,
            { id: ingredientId, name: body.name, credit_cents: body.credit_cents },
          ],
        }));
        return { status: 'ok', ingredientId } as const;
      }),
    updateIngredient: (ingredientId, body) =>
      write('updateIngredient', body, () => {
        dishes = dishes.map((d) => ({
          ...d,
          ingredients: d.ingredients.map((i) =>
            i.id === ingredientId
              ? {
                  ...i,
                  name: body.name ?? i.name,
                  credit_cents: body.credit_cents ?? i.credit_cents,
                }
              : i,
          ),
        }));
        return done;
      }),
    archiveIngredient: (ingredientId) =>
      write('archiveIngredient', {}, () => {
        dishes = dishes.map((d) => ({
          ...d,
          ingredients: d.ingredients.filter((i) => i.id !== ingredientId),
        }));
        return done;
      }),
    createOption: (itemId, body) =>
      write('createOption', body, () => {
        const optionId = fresh();
        change(itemId, (d) => ({
          ...d,
          options: [
            ...d.options,
            { id: optionId, name: body.name, surcharges: body.surcharges, removed: false },
          ],
        }));
        return { status: 'ok', optionId } as const;
      }),
    changeOptionPrices: (optionId, body) =>
      write('changeOptionPrices', body, () => {
        changeOption(optionId, (o) => ({
          ...o,
          surcharges: o.surcharges.map((s) => ({
            ...s,
            surcharge_cents:
              body.surcharges.find((x) => x.variant_id === s.variant_id)?.surcharge_cents ??
              s.surcharge_cents,
          })),
        }));
        return done;
      }),
    archiveOption: (optionId) =>
      write('archiveOption', {}, () => {
        changeOption(optionId, (o) => ({ ...o, removed: true }));
        return done;
      }),
    restoreOption: (optionId) =>
      write('restoreOption', {}, () => {
        changeOption(optionId, (o) => ({ ...o, removed: false }));
        return done;
      }),
    createCategory: (body) =>
      write('createCategory', body, () => {
        const categoryId = fresh();
        categories.push({ id: categoryId, name: body.name, sizes: [] });
        return { status: 'ok', categoryId } as const;
      }),
    renameCategory: (categoryId, name) =>
      write('renameCategory', { name }, () => {
        changeCategory(categoryId, (c) => ({ ...c, name }));
        return done;
      }),
    moveCategory: (categoryId, position) =>
      write('moveCategory', { position }, () => {
        categories = moveIn(categories, categoryId, position);
        return done;
      }),
    removeCategory: (categoryId) =>
      write('removeCategory', {}, () => {
        categories = categories.filter((c) => c.id !== categoryId);
        return done;
      }),
    createSize: (categoryId, body) =>
      write('createSize', body, () => {
        const sizeId = fresh();
        changeCategory(categoryId, (c) => ({
          ...c,
          sizes: [...c.sizes, { id: sizeId, name: body.name }],
        }));
        return { status: 'ok', sizeId } as const;
      }),
    renameSize: (sizeId, name) =>
      write('renameSize', { name }, () => {
        categories = categories.map((c) => ({
          ...c,
          sizes: c.sizes.map((s) => (s.id === sizeId ? { ...s, name } : s)),
        }));
        return done;
      }),
    moveSize: (sizeId, position) =>
      write('moveSize', { position }, () => {
        categories = categories.map((c) =>
          c.sizes.some((s) => s.id === sizeId)
            ? { ...c, sizes: moveIn(c.sizes, sizeId, position) }
            : c,
        );
        return done;
      }),
    removeSize: (sizeId) =>
      write('removeSize', {}, () => {
        categories = categories.map((c) => ({
          ...c,
          sizes: c.sizes.filter((s) => s.id !== sizeId),
        }));
        return done;
      }),
    setSizePrice: (itemId, body) =>
      write('setSizePrice', body, () => {
        const variantId = fresh();
        change(itemId, (d) => ({
          ...d,
          variants: [
            ...d.variants,
            { id: variantId, size: body.size_id, price_cents: body.price_cents },
          ],
        }));
        return { status: 'ok', changed: true, variantId } as const;
      }),
    removeSizePrice: (itemId, sizeId) =>
      write('removeSizePrice', { size_id: sizeId }, () => {
        change(itemId, (d) => ({ ...d, variants: d.variants.filter((v) => v.size !== sizeId) }));
        return done;
      }),
    createChoiceGroup: (itemId, body) =>
      write('createChoiceGroup', body, () => {
        const groupId = fresh();
        change(itemId, (d) => ({
          ...d,
          groups: [
            ...d.groups,
            {
              id: groupId,
              name: body.name,
              choices: body.choices.map((c) => ({
                id: fresh(),
                name: c.name,
                surcharge_cents: c.surcharge_cents,
              })),
            },
          ],
        }));
        return { status: 'ok', groupId } as const;
      }),
    renameChoiceGroup: (groupId, name) =>
      write('renameChoiceGroup', { name }, () => {
        changeGroups((groups) => groups.map((g) => (g.id === groupId ? { ...g, name } : g)));
        return done;
      }),
    removeChoiceGroup: (groupId) =>
      write('removeChoiceGroup', {}, () => {
        changeGroups((groups) => groups.filter((g) => g.id !== groupId));
        return done;
      }),
    createChoice: (groupId, body) =>
      write('createChoice', body, () => {
        const choiceId = fresh();
        changeGroups((groups) =>
          groups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  choices: [
                    ...g.choices,
                    { id: choiceId, name: body.name, surcharge_cents: body.surcharge_cents },
                  ],
                }
              : g,
          ),
        );
        return { status: 'ok', choiceId } as const;
      }),
    updateChoice: (choiceId, body) =>
      write('updateChoice', body, () => {
        changeGroups((groups) =>
          groups.map((g) => ({
            ...g,
            choices: g.choices.map((c) =>
              c.id === choiceId
                ? {
                    ...c,
                    name: body.name ?? c.name,
                    surcharge_cents: body.surcharge_cents ?? c.surcharge_cents,
                  }
                : c,
            ),
          })),
        );
        return done;
      }),
    removeChoice: (choiceId) =>
      write('removeChoice', {}, () => {
        changeGroups((groups) =>
          groups.map((g) => ({ ...g, choices: g.choices.filter((c) => c.id !== choiceId) })),
        );
        return done;
      }),
    copyChoiceGroups: (itemId, body) =>
      write('copyChoiceGroups', body, () => {
        const from = dishes.find((d) => d.id === body.from_item_id)?.groups ?? [];
        const copies = from.map((g) => ({
          ...g,
          id: fresh(),
          choices: g.choices.map((c) => ({ ...c, id: fresh() })),
        }));
        change(itemId, (d) => ({ ...d, groups: [...d.groups, ...copies] }));
        return { status: 'ok', groupIds: copies.map((g) => g.id) } as const;
      }),
    assignPriceSize: (itemId, sizeId) =>
      write('assignPriceSize', { size_id: sizeId }, () => {
        change(itemId, (d) => ({
          ...d,
          variants: d.variants.map((v) => ({ ...v, size: sizeId })),
        }));
        return done;
      }),
    setSinglePrice: (itemId, body) =>
      write('setSinglePrice', body, () => {
        const variantId = fresh();
        change(itemId, (d) => ({
          ...d,
          variants: [{ id: variantId, size: null, price_cents: body.price_cents }],
        }));
        return { status: 'ok', changed: true, variantId } as const;
      }),
  };
  return { api, sent, bodies, reads };
}

// Jede ändernde Funktion der API, die die Seite aufruft, kommt in der Tabelle vor.
export const ALL_WRITES: readonly WriteName[] = [
  'createItem',
  'changePrices',
  'changeDetails',
  'changeLegal',
  'setAvailability',
  'archiveItem',
  'restoreItem',
  'createIngredient',
  'updateIngredient',
  'archiveIngredient',
  'createOption',
  'changeOptionPrices',
  'archiveOption',
  'restoreOption',
  'createCategory',
  'renameCategory',
  'moveCategory',
  'removeCategory',
  'createSize',
  'renameSize',
  'moveSize',
  'removeSize',
  'setSizePrice',
  'removeSizePrice',
  'createChoiceGroup',
  'renameChoiceGroup',
  'removeChoiceGroup',
  'createChoice',
  'updateChoice',
  'removeChoice',
  'copyChoiceGroups',
  'assignPriceSize',
  'setSinglePrice',
];
