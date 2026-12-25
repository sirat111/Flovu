// Was eine Simulation kostet. Gerechnet wird in ganzen Millionstel Dollar. Der Anbieter liefert über seine Schnittstelle
// keine Kosten; alles hier ist unsere Rechnung mit seinen veröffentlichten Preisen, nicht seine Abrechnung.
//
// Quelle: https://www.retellai.com/pricing, gelesen am 2026-12-25 (Chat, je Nachricht). Beide Seiten zahlen: die KI und der
// gespielte Gast. Die Bewertung ist eine Einheit je Simulation; ihr Betrag steht nirgends, angenommen ist der höchste
// Preis je Nachricht der Liste. Dazu passen die Beträge der Läufe vom 2026-12-04 (0,40 $ und 0,37 $).
export const PRICE_SOURCE = 'https://www.retellai.com/pricing, gelesen am 2026-12-25';

const MESSAGE_MICRO_USD: ReadonlyMap<string, number> = new Map([
  ['gpt-6.1-terra', 10_000],
  ['gpt-4.1', 15_000],
  ['gpt-4.1-mini', 4_000],
]);
const EVALUATION_MICRO_USD = 20_800;

// Ein gewöhnliches Bestellgespräch, etwas länger als die 4 bis 9 und 2 bis 6 Nachrichten der Läufe vom 2026-12-04. Je
// Nachricht, Aufrufe und Antworten eingerechnet, wuchs der Verlauf in 116 Simulationen im Mittel um 250 Zeichen, in neun
// von zehn um höchstens 300; zwei von drei Nachrichten sagte die KI.
const USUAL = { agent: 10, caller: 7 };
const HISTORY_CHARS_PER_MESSAGE = 300;

// „A chat conversation went past 400 messages“ beendet die Simulation (retell-ai/doku, llm-simulation-testing.md): die
// 401. Nachricht und eine, die schon unterwegs ist. Am teuersten ist es, wenn alle von der KI kommen.
const LONGEST = { agent: 402, caller: 0 };

// Über 4.000 Token verlangt der Anbieter bei Anrufen einen Aufschlag im Verhältnis; es zählen Anweisungen, Verlauf und
// Antworten der Werkzeuge (retell-ai/doku, accounts/billing-exceptions.md, Rule 2). Ob das auch je Chat-Nachricht gilt,
// steht nirgends; hier gilt es vorsichtshalber. Drei Zeichen je Token ist für Deutsch hoch geschätzt.
const FREE_TOKENS = 4_000;
const CHARS_PER_TOKEN = 3;

// Mehr als das nimmt die Obergrenze nicht an: ein Tippfehler soll keinen vierstelligen Lauf erlauben.
const MAX_LIMIT_MICRO_USD = 1_000_000_000;

export const COST_ASSUMPTIONS = [
  'Preis der Bewertung je Simulation (nirgends genannt; angenommen 0,0208 $)',
  'Aufschlag für lange Anweisungen und langen Verlauf (nur für Anrufe beschrieben; vorsichtshalber gerechnet)',
  'Länge des Verlaufs im teuersten Fall (gemessen an früheren Simulationen, nicht vom Anbieter begrenzt)',
] as const;

export class UnknownPriceError extends Error {
  override readonly name = 'UnknownPriceError';
}

export interface Messages {
  readonly agent: number;
  readonly caller: number;
  // Länge des Verlaufs vor jeder Nachricht der KI, über alle ihre Nachrichten zusammengezählt.
  readonly historyChars: number;
}

export interface RunCosts {
  // Der teuerste Fall: ein Gespräch, das erst der Anbieter nach 400 Nachrichten beendet.
  readonly maxMicroUsd: number;
  readonly usualMicroUsd: number;
  // `undefined`: Länge unbekannt, dann das Höchste.
  readonly ofRun: (messages: Messages | undefined) => number;
}

function priceOf(model: string): number {
  const price = MESSAGE_MICRO_USD.get(model);
  if (price === undefined)
    throw new UnknownPriceError(`kein belegter Preis für das Modell ${model}`);
  return price;
}

export function costsOf(input: {
  readonly agentModel: string;
  readonly callerModel: string;
  // Länge der Anweisungen, die die KI höchstens auf einmal bekommt.
  readonly promptChars: number;
}): RunCosts {
  const price = priceOf(input.agentModel);
  const caller = priceOf(input.callerModel);
  const scaled = (chars: number): number =>
    Math.ceil((price * Math.ceil(chars / CHARS_PER_TOKEN)) / FREE_TOKENS);
  const agent = Math.max(price, scaled(input.promptChars));
  const priced = (messages: Messages): number =>
    messages.agent * agent +
    messages.caller * caller +
    scaled(messages.historyChars) +
    EVALUATION_MICRO_USD;
  const maxMicroUsd = priced(withHistory(LONGEST));
  return {
    maxMicroUsd,
    usualMicroUsd: priced(withHistory(USUAL)),
    ofRun: (messages) => (messages === undefined ? maxMicroUsd : priced(messages)),
  };
}

// Vor der n-ten Nachricht der KI steht der Anteil des Gesprächs, der bis dahin gesprochen ist.
function withHistory({ agent, caller }: Omit<Messages, 'historyChars'>): Messages {
  const perTurn = (HISTORY_CHARS_PER_MESSAGE * (agent + caller)) / agent;
  return { agent, caller, historyChars: Math.ceil((perTurn * agent * (agent - 1)) / 2) };
}

// Die Obergrenze, wie ein Mensch sie tippt: „35“, „35,50“ oder „0.5“. Alles andere ist keine.
export function parseUsd(text: string): number | undefined {
  const match = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(text);
  if (match === null) return undefined;
  const [, whole = '', cents = ''] = match;
  const microUsd = Number(whole) * 1_000_000 + Number(cents.padEnd(2, '0')) * 10_000;
  return microUsd > 0 && microUsd <= MAX_LIMIT_MICRO_USD ? microUsd : undefined;
}

export function formatUsd(microUsd: number): string {
  return `${(Math.ceil(microUsd / 10_000) / 100).toFixed(2).replace('.', ',')} $`;
}
