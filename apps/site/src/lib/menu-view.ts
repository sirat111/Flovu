import type { PublicMenu, PublicMenuItem } from '@fluvo/schemas/site';
import { allergenText, formatCents } from './format.js';

// Anzeige-Modell der Karte für die gemeinsamen Bausteine: alles als fertiger Text, damit die `.astro`-Dateien nur noch
// zeichnen. Preise werden nur formatiert, nie gerechnet; die Reihenfolge kommt aus der Karte.

export const UNAVAILABLE_TEXT = 'momentan aus';

export interface PriceLine {
  readonly name: string;
  readonly price: string;
}

export interface ItemView {
  readonly name: string;
  readonly number: string | null;
  readonly description: string | null;
  readonly available: boolean;
  // „momentan aus“ als Text, damit der Zustand nicht nur an einer Farbe hängt.
  readonly availabilityText: string | null;
  readonly allergenText: string;
  readonly sizes: readonly PriceLine[];
  readonly extras: readonly {
    readonly name: string;
    readonly surcharges: readonly { readonly size: string; readonly price: string }[];
  }[];
  readonly choiceGroups: readonly {
    readonly name: string;
    readonly choices: readonly { readonly name: string; readonly surcharge: string | null }[];
  }[];
}

export interface CategoryView {
  readonly name: string;
  // Sprungziel der Überschrift; trägt keinen Text der Karte.
  readonly headingId: string;
  readonly items: readonly ItemView[];
}

export interface MenuView {
  readonly isEmpty: boolean;
  readonly categories: readonly CategoryView[];
}

const surcharge = (cents: number): string => `+${formatCents(cents)}`;
// Der Aufpreis einer Wahl steht in Worten da: Ein bloßes Pluszeichen liest ein Vorleser als „plus“, ohne zu sagen,
// wofür. Bei den Extras sagt es schon die Überschrift („gegen Aufpreis“).
const choiceSurcharge = (cents: number): string => `Aufpreis ${formatCents(cents)}`;

function itemView(item: PublicMenuItem): ItemView {
  const number = item.item_number?.trim() ?? '';
  return {
    name: item.name,
    number: number === '' ? null : number,
    description: item.description,
    available: item.available,
    availabilityText: item.available ? null : UNAVAILABLE_TEXT,
    allergenText: allergenText(item.allergens),
    sizes: item.variants.map((v) => ({ name: v.name, price: formatCents(v.price_cents) })),
    // Aufpreise in der Reihenfolge der Größen; ein Aufpreis gilt nach dem Schema immer einer Größe dieses Gerichts.
    extras: item.options.map((option) => ({
      name: option.name,
      surcharges: item.variants.flatMap((variant) => {
        const match = option.surcharges.find((s) => s.variant_id === variant.id);
        return match === undefined
          ? []
          : [{ size: variant.name, price: surcharge(match.surcharge_cents) }];
      }),
    })),
    choiceGroups: item.choice_groups.map((group) => ({
      name: group.name,
      choices: group.choices.map((choice) => ({
        name: choice.name,
        surcharge: choice.surcharge_cents === 0 ? null : choiceSurcharge(choice.surcharge_cents),
      })),
    })),
  };
}

export function toMenuView(menu: PublicMenu): MenuView {
  return {
    isEmpty: menu.categories.length === 0,
    categories: menu.categories.map((category, index) => ({
      name: category.name,
      headingId: `kategorie-${index + 1}`,
      items: category.items.map(itemView),
    })),
  };
}
