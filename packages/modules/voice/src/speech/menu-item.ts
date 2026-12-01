import type { MenuItemCheck } from '@fluvo/schemas';
import { choiceGroupsText } from './choice-groups.js';
import { either, euro, fitting } from './format.js';

// Der Preis steht im Ergebnis, wie ihn die Rechnung nennt; der Satz rechnet nichts.
export function speakMenuItemCheck(result: MenuItemCheck): string {
  switch (result.outcome) {
    case 'found': {
      const what =
        result.variant_name === null
          ? result.item_name
          : `${result.item_name}, ${result.variant_name},`;
      return fitting(
        `${what} kostet ${euro(result.price_cents)}.`,
        `Das kostet ${euro(result.price_cents)}.`,
      );
    }
    case 'ambiguous':
      return fitting(
        `Meinen Sie ${either(result.candidates.map((c) => c.name))}?`,
        'Dazu gibt es mehrere Gerichte. Welches genau?',
      );
    case 'not_found':
      return 'Das habe ich auf der Karte nicht gefunden.';
    case 'part_not_on_item':
      return 'Das kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.';
    case 'indistinguishable':
      return 'Dazu gibt es mehrere gleichnamige Gerichte. Einen Moment bitte, ich verbinde Sie mit dem Restaurant.';
    case 'unavailable':
      return fitting(
        `${result.item_name} ist gerade leider nicht verfügbar.`,
        'Das ist gerade leider nicht verfügbar.',
      );
    case 'size_unknown':
      return fitting(
        `${result.item_name} gibt es in ${either(result.sizes.map((s) => s.name))}. Welche Größe?`,
        `Es gibt ${either(result.sizes.map((s) => s.name))}. Welche Größe?`,
        'Welche Größe soll es sein?',
      );
    case 'choice_needed': {
      const groups = choiceGroupsText(result.groups);
      return fitting(
        `Bei ${result.item_name} bitte noch wählen. ${groups}.`,
        `Bitte noch wählen. ${groups}.`,
        'Dazu ist noch eine Auswahl nötig. Was soll es sein?',
      );
    }
  }
}
