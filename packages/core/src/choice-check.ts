import type { Tx } from '@fluvo/db';
import type { MenuItemCheck, OrderingMenuChoiceGroup, OrderingMenuItem } from '@fluvo/schemas';
import { readOrderingMenu } from './ordering-menu.js';

// Die Wahlen einer Position gegen die Pflichtgruppen ihres Artikels, gemeinsam fuer Artikel- und Angebotspruefung,
// damit beide denselben naechsten Schritt nennen. Aufgeloest wird nur ueber IDs aus der Rueckfrage, nie ueber Namen.

export type ChoiceGroupCandidate = Extract<
  MenuItemCheck,
  { readonly outcome: 'choice_needed' }
>['groups'][number];

// `foreign`: eine Wahl-ID gehoert zu keiner Gruppe dieses Artikels. Sonst die Gruppen, die noch nicht genau eine Wahl
// haben (keine oder zwei), mit den IDs fuer die Antwort.
export type ChoiceCheck =
  | { readonly foreign: true }
  | { readonly foreign: false; readonly open: readonly ChoiceGroupCandidate[] };

export function checkChoices(
  groups: readonly OrderingMenuChoiceGroup[],
  choiceIds: readonly string[],
): ChoiceCheck {
  const chosen = new Map(groups.map((group) => [group.id, 0]));
  for (const id of choiceIds) {
    const group = groups.find((g) => g.choices.some((choice) => choice.id === id));
    if (group === undefined) return { foreign: true };
    chosen.set(group.id, (chosen.get(group.id) ?? 0) + 1);
  }
  return {
    foreign: false,
    open: groups
      .filter((group) => chosen.get(group.id) !== 1)
      .map((group) => ({
        group_id: group.id,
        name: group.name,
        choices: group.choices.map((choice) => ({ choice_id: choice.id, name: choice.name })),
      })),
  };
}

// Ob eine Position eine Groessen-, Wahl-, Extra- oder Zutaten-ID nennt, die nicht zu ihrem Artikel gehoert. Ein
// entferntes Extra und eine entfernte Zutat stehen nicht auf der Karte und gelten ebenso als fremd. Ohne Groessen-ID
// (eine Artikelpruefung, die noch nach der Groesse fragt) zaehlen nur die uebrigen Teile.
export function hasForeignPart(
  item: OrderingMenuItem,
  position: {
    readonly variant_id?: string | undefined;
    readonly choice_ids?: readonly string[] | undefined;
    readonly option_ids?: readonly string[] | undefined;
    readonly removed_ingredient_ids?: readonly string[] | undefined;
  },
): boolean {
  if (
    position.variant_id !== undefined &&
    !item.variants.some((v) => v.id === position.variant_id)
  ) {
    return true;
  }
  const options = new Set(item.options.map((o) => o.id));
  if ((position.option_ids ?? []).some((id) => !options.has(id))) return true;
  const ingredients = new Set(item.ingredients.map((i) => i.id));
  if ((position.removed_ingredient_ids ?? []).some((id) => !ingredients.has(id))) return true;
  return checkChoices(item.choice_groups, position.choice_ids ?? []).foreign;
}

// Ein bestellbarer Artikel der eigenen Karte zur ID, sonst `null`.
export async function orderableItem(tx: Tx, itemId: string): Promise<OrderingMenuItem | null> {
  const menu = await readOrderingMenu(tx);
  for (const category of menu.categories) {
    const item = category.items.find((i) => i.id === itemId);
    if (item !== undefined) return item;
  }
  return null;
}
