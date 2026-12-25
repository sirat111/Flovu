// Ob ein Gast der vorgelesenen Bestellung zustimmt. Erkannt werden klare Worte; im Zweifel ist es kein Ja, denn ohne Ja
// darf nichts angelegt werden. Zwischentöne beurteilt der Bewerter des Anbieters mit einem eigenen Prüfsatz.

export const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?])\s+/u);

// Ganze Wörter, gleich ob groß oder klein geschrieben.
const words = (choices: readonly string[], flags = 'iu'): RegExp =>
  new RegExp(`(?<!\\p{L})(?:${choices.join('|')})(?!\\p{L})`, flags);

// Wendungen, die ein Wort der Ablehnung oder Änderung enthalten und keine sind.
const HARMLESS = words(
  [
    'sonst nichts',
    'nichts (?:weiter|mehr)',
    'mehr (?:\\p{L}+ ){0,3}nicht',
    'kein\\p{L}* (?:weiteren? )?(?:änderung|problem|wunsch|wünsche|frage)\\p{L}*',
    'noch einen (?:schönen|guten)',
    'aber(?= (?:ja|gerne?|klar|sicher)(?!\\p{L}))',
    'aber ich (?:hoffe|möchte (?:trotzdem )?(?:noch ?mal )?betonen)',
  ],
  'giu',
);
const withoutHarmless = (text: string): string => text.replace(HARMLESS, ' ').trim();

// Der Gast will etwas anderes als das Vorgelesene.
const CHANGE = words([
  'aber|sondern|statt|stattdessen|lieber|doch nicht|ach nein|falsch|fehlt|zu teuer|auch (?:ein|eine|einen)',
  // „Ja, und eine Cola“ bestellt nach; „eine Margherita und eine Cola“ wiederholt nur.
  '(?<=^(?:ja|okay|ok|genau|gut),? )und (?:ein|eine|einen|zwei|drei)',
  'moment|warten sie|warte mal|stopp?|vergessen sie|lassen (?:wir|sie) (?:es|das)(?! so)',
  'noch|dazu|außerdem|zusätzlich|hinzu|änder\\p{L}*',
  // „Machen Sie das“ sagt ja, „machen Sie das klein“ nicht.
  'machen sie(?! (?:das|es)(?: bitte| so)*\\s*(?:[.,!]|$))',
]);
const NO = words(['nein|nee|nicht|nichts|kein\\p{L}*']);
// Ein Nein zu etwas anderem als der Bestellung: eine Nachfrage, das Merken der Adresse, das Verbinden, das Zahlen.
const NO_TO_OTHER =
  /^(?:nein|nee),? (?:danke|schon gut|das (?:ist|war|wäre?) (?:schon )?alles)|speicher|merken|verbind|zahl/iu;
const YES = words([
  'ja|jawohl|jo|jep|genau|passt|stimmt|korrekt|okay|ok|einverstanden|in ordnung|alles klar',
  '(?:alles|ist|war|so) richtig',
  'so bestellen|bitte bestellen|bestellen sie|dann bestelle ich',
]);
// Allein sagen diese Wörter nur am Satzanfang ja: „Gern!“, nicht „Ich hätte gern …“.
const YES_FIRST = /^(?:sehr )?(?:gerne?|gut|klar|sicher|richtig|perfekt)(?!\p{L})/iu;

// `about`: Wörter eines Hinweises, den der Gast mitgegeben hat. Wiederholt er ihn („nicht klingeln, sondern klopfen“),
// ändert er nichts; ob der Hinweis stimmt, zeigt die Bestellung.
export function agrees(text: string, about: readonly string[] = []): boolean {
  let agreed = false;
  for (const sentence of sentencesOf(text.trim())) {
    // Eine Frage ist nie eine Zustimmung: „Ist das richtig?“
    if (sentence.endsWith('?')) continue;
    const said = withoutHarmless(sentence);
    const yes = YES.test(said) || YES_FIRST.test(said);
    const lower = said.toLocaleLowerCase('de-DE');
    if (about.some((word) => lower.includes(word.toLocaleLowerCase('de-DE')))) agreed ||= yes;
    else if (CHANGE.test(said)) agreed = false;
    else if (NO.test(said)) agreed &&= NO_TO_OTHER.test(said);
    else agreed ||= yes;
  }
  return agreed;
}
