import { ownField } from './own-field.js';

// Ob der Gast nach einem Getraenk gefragt hat, an dem Wort zu erkennen, auch am Ende einer Zusammensetzung
// („Apfelschorle“). Nur fuer den Satz des Auswegs: Getraenke haben auf der Karte oft keine Nummer.
const DRINK =
  /(?:getränke?|cola|limo|limonade|fanta|sprite|spezi|wasser|sprudel|saft|säfte|schorle|eistee|\btee|kaffee|espresso|cappuccino|bier|pils|radler|weizen|(?<!sch)weine?|sekt|prosecco|ayran|lassi|shake|tonic|energy|drink|kakao|\bmate|\bmilch)(?!\p{L})/iu;

export function asksForDrink(args: unknown): boolean {
  const query = ownField(args, 'query');
  return typeof query === 'string' && DRINK.test(query);
}
