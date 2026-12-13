import type { MenuItemCheck } from '@fluvo/schemas';
import { choiceGroupsText } from './choice-groups.js';
import { either, euro, fitting, partsText } from './format.js';

type Found = Extract<MenuItemCheck, { readonly outcome: 'found' }>;
type ComboCheck = Extract<
  MenuItemCheck,
  { readonly outcome: 'combo_found' | 'combo_ambiguous' | 'combo_unavailable' }
>;

function comboText(result: ComboCheck): string {
  switch (result.outcome) {
    // Nichts zu sagen: Die KI fragt die Gerichte dazu selbst ab.
    case 'combo_found':
      return '';
    case 'combo_ambiguous':
      return fitting(
        `Meinen Sie ${either(result.names)}?`,
        'Dazu gibt es mehrere Angebote. Welches genau?',
      );
    case 'combo_unavailable':
      return fitting(
        `${result.name} ist gerade leider nicht verfügbar.`,
        'Das ist gerade leider nicht verfügbar.',
      );
  }
}

function whichPartText(
  result: Extract<MenuItemCheck, { readonly outcome: 'extra_unknown' | 'without_unknown' }>,
): string {
  switch (result.outcome) {
    case 'extra_unknown': {
      const [only, second] = result.candidates;
      if (only !== undefined && second === undefined) return yesOrNo(only.name);
      const names = either(result.candidates.map((c) => c.name));
      return fitting(
        `Bei ${result.item_name} gibt es als Extra ${names}. Welches meinen Sie?`,
        `Als Extra gibt es ${names}. Welches meinen Sie?`,
        'Welches Extra meinen Sie genau?',
      );
    }
    case 'without_unknown': {
      const [only, second] = result.candidates;
      if (only !== undefined && second === undefined) return yesOrNo(only.name);
      const names = either(result.candidates.map((c) => c.name));
      return fitting(
        `Bei ${result.item_name} kann ich ${names} weglassen. Was soll weg?`,
        `Weglassen kann ich ${names}. Was soll weg?`,
        'Was genau soll weggelassen werden?',
      );
    }
  }
}

// Der Preis steht im Ergebnis, wie ihn die Rechnung nennt; der Satz rechnet nichts.
export function speakMenuItemCheck(result: MenuItemCheck): string {
  switch (result.outcome) {
    case 'found':
      return foundText(result);
    case 'extra_unknown':
    case 'without_unknown':
      return whichPartText(result);
    // Nur, was flovu nicht findet; nie eine Aussage darüber, was in einem Gericht steckt.
    case 'part_not_offered':
      return result.part === 'extra'
        ? fitting(
            `Das finde ich bei ${result.item_name} nicht als Extra.`,
            'Das finde ich dabei nicht als Extra.',
          )
        : fitting(
            `Das finde ich bei ${result.item_name} nicht unter den Zutaten, die ich weglassen kann.`,
            'Das finde ich dabei nicht unter den Zutaten, die ich weglassen kann.',
          );
    case 'part_indistinguishable':
      return result.part === 'extra'
        ? 'Dazu gibt es mehrere gleichnamige Extras. Einen Moment bitte, ich verbinde Sie mit dem Restaurant.'
        : 'Dazu gibt es mehrere gleichnamige Zutaten. Einen Moment bitte, ich verbinde Sie mit dem Restaurant.';
    case 'price_missing':
      return 'Den Preis dafür kann ich nicht sicher nennen. Ich verbinde Sie mit dem Restaurant.';
    case 'ambiguous':
      return fitting(
        `Meinen Sie ${either(result.candidates.map((c) => c.name))}?`,
        'Dazu gibt es mehrere Gerichte. Welches genau?',
      );
    case 'combo_found':
    case 'combo_ambiguous':
    case 'combo_unavailable':
      return comboText(result);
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

// Bei genau einem Kandidaten eine Ja/Nein-Frage statt einer Auswahl aus einem.
function yesOrNo(name: string): string {
  return fitting(`Meinen Sie ${name}?`, 'Meinen Sie das?');
}

function foundText(result: Found): string {
  const price = euro(result.price_cents);
  const parts = partsText(result.option_names, result.removed_names);
  if (parts === '') {
    const what =
      result.variant_name === null
        ? result.item_name
        : `${result.item_name}, ${result.variant_name},`;
    return fitting(`${what} kostet ${price}.`, `Das kostet ${price}.`);
  }
  const what =
    result.variant_name === null
      ? `${result.item_name} ${parts}`
      : `${result.item_name}, ${result.variant_name}, ${parts}`;
  return fitting(
    `${what} kostet ${price}.`,
    `${result.item_name} ${parts} kostet ${price}.`,
    `Das kostet ${parts} ${price}.`,
    // Was der Gast selbst gewaehlt hat, bleibt hoerbar; eher faellt der Preis weg, den die Zusammenfassung nennt.
    `In Ordnung, ${parts}.`,
    `Das kostet mit Ihren Wünschen ${price}.`,
  );
}
