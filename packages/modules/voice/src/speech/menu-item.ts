import { SINGLE_PRICE_VARIANT_NAME, type MenuItemCheck } from '@fluvo/schemas';
import { choiceGroupsText } from './choice-groups.js';
import { either, euro, fitting, partsText, withLead } from './format.js';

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
      if (result.once_only === true) return onceText(result.candidates.map((c) => c.name));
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

// Antworten ohne weitere Angaben haben genau einen Satz.
const FIXED_TEXT = {
  price_missing:
    'Den Preis dafür kann ich nicht sicher nennen. Ich verbinde Sie mit dem Restaurant.',
  kind_only: 'Davon gibt es mehrere. Sagen Sie mir bitte den genauen Namen.',
  not_found: 'Das habe ich auf der Karte nicht gefunden.',
  part_not_on_item: 'Das kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.',
  indistinguishable:
    'Dazu gibt es mehrere gleichnamige Gerichte. Einen Moment bitte, ich verbinde Sie mit dem Restaurant.',
} as const satisfies Partial<Record<MenuItemCheck['outcome'], string>>;

function hasFixedText(
  result: MenuItemCheck,
): result is Extract<MenuItemCheck, { readonly outcome: keyof typeof FIXED_TEXT }> {
  return Object.hasOwn(FIXED_TEXT, result.outcome);
}

// Was der Aufruf schon trug. Pflicht, damit jede Aufrufstelle es ausdruecklich weiss.
export interface SpokenMenuItemCall {
  // Eine Groesse in den Worten des Gastes oder die Kennung des Gerichts: Dann ist es nicht mehr die erste Frage nach der
  // Groesse dieses Gerichts.
  readonly sizeOrItemIdGiven: boolean;
  // Ohne Bestellart rechnet der Kern mit Lieferung; der Preis kann je Bestellart verschieden sein. Dann nennt kein Satz
  // einen Betrag, sonst hoerte der Gast womoeglich einen anderen als in der Zusammenfassung.
  readonly orderTypeKnown: boolean;
}

// Der Preis steht im Ergebnis, wie ihn die Rechnung nennt; der Satz rechnet nichts. Die Saetze zu Angeboten nennen nie
// einen Betrag.
export function speakMenuItemCheck(result: MenuItemCheck, call: SpokenMenuItemCall): string {
  if (hasFixedText(result)) return FIXED_TEXT[result.outcome];
  switch (result.outcome) {
    case 'found':
      return call.orderTypeKnown ? foundText(result) : notedText(result);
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
    case 'ambiguous':
      return fitting(
        `Meinen Sie ${either(result.candidates.map((c) => c.name))}?`,
        'Dazu gibt es mehrere Gerichte. Welches genau?',
      );
    case 'similar':
      return fitting(
        `Meinen Sie ${either(result.candidates.map((c) => c.name))}?`,
        'Das habe ich nicht genau verstanden. Wie heißt das Gericht?',
      );
    case 'combo_found':
    case 'combo_ambiguous':
    case 'combo_unavailable':
      return comboText(result);
    case 'unavailable':
      return fitting(
        `${result.item_name} ist gerade leider nicht verfügbar.`,
        'Das ist gerade leider nicht verfügbar.',
      );
    case 'size_unknown':
      return sizeText(result, call.sizeOrItemIdGiven);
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

// Erst kurz fragen; die Groessen nennt der Satz, sobald der Aufruf eine Groesse oder die Kennung des Gerichts traegt: Die
// genannte Groesse passte zu keiner, oder der Gast fragte zurueck, welche es gibt, und die KI prueft dasselbe Gericht
// erneut. Sonst kaeme derselbe kurze Satz in einer Schleife. Das Gericht steht dabei, weil der Gast mehrere in einem
// Satz nennen kann und die Frage dann mehrmals kommt. Hat das Gericht nur eine Groesse, gibt es nichts zu waehlen.
function sizeText(
  result: Extract<MenuItemCheck, { readonly outcome: 'size_unknown' }>,
  followUp: boolean,
): string {
  const [only, second] = result.sizes;
  if (only !== undefined && second === undefined) {
    const oneSize = 'gibt es nur in einer Größe. Passt das?';
    return only.name === SINGLE_PRICE_VARIANT_NAME
      ? fitting(`${result.item_name} ${oneSize}`, `Das ${oneSize}`)
      : fitting(`${result.item_name} gibt es nur in ${only.name}. Passt das?`, `Das ${oneSize}`);
  }
  if (!followUp) return fitting(`${result.item_name}, welche Größe?`, 'Welche Größe?');
  const sizes = either(result.sizes.map((s) => s.name));
  return fitting(
    `${result.item_name} gibt es in ${sizes}. Welche Größe?`,
    `Es gibt ${sizes}. Welche Größe?`,
    'Welche Größe soll es sein?',
  );
}

const ONCE = 'Ein Extra geht am Telefon nur einmal.';

function onceText(names: readonly string[]): string {
  return fitting(
    `${ONCE} Einmal ${either(names.map((name) => withLead('extra', name)))}?`,
    `${ONCE} Möchten Sie es einmal?`,
  );
}

// Steht vor der Bestaetigung, wenn der Gast mehr von einem Extra wollte, das er schon hat.
const onceLead = (result: Found): string => (result.once_only === true ? `${ONCE} ` : '');

// Bei genau einem Kandidaten eine Ja/Nein-Frage statt einer Auswahl aus einem.
function yesOrNo(name: string): string {
  return fitting(`Meinen Sie ${name}?`, 'Meinen Sie das?');
}

// Das Gericht mit Groesse und gewaehlten Optionen: „Softdrink, 0,5 l, Orange“.
const pickedText = ({ item_name, variant_name, choice_names = [] }: Found): string =>
  [item_name, ...(variant_name === null ? [] : [variant_name]), ...choice_names].join(', ');

function foundText(result: Found): string {
  const price = euro(result.price_cents);
  const parts = partsText(result.option_names, result.removed_names);
  const picked = pickedText(result);
  const comma = picked === result.item_name ? '' : ',';
  if (parts === '') return fitting(`${picked}${comma} kostet ${price}.`, `Das kostet ${price}.`);
  const once = onceLead(result);
  const what = `${picked}${comma} ${parts}`;
  return fitting(
    `${once}${what} kostet ${price}.`,
    `${once}${result.item_name} ${parts} kostet ${price}.`,
    `${once}Das kostet ${parts} ${price}.`,
    // Was der Gast selbst gewaehlt hat, bleibt hoerbar; eher faellt der Preis weg, den die Zusammenfassung nennt.
    `${once}In Ordnung, ${parts}.`,
    `${once}Das kostet mit Ihren Wünschen ${price}.`,
  );
}

// Dasselbe ohne Betrag, bestaetigt mit „notiert“ wie im globalen Prompt vor der Zusammenfassung.
function notedText(result: Found): string {
  const parts = partsText(result.option_names, result.removed_names);
  const what = pickedText(result);
  if (parts === '') return fitting(`${what}, notiert.`, 'Notiert.');
  const once = onceLead(result);
  return fitting(
    `${once}${what}, ${parts}, notiert.`,
    `${once}${result.item_name} ${parts}, notiert.`,
    `${once}Notiert, ${parts}.`,
    `${once}Notiert.`,
  );
}
