import { describe, expect, it } from 'vitest';
import { costsOf, formatUsd, parseUsd, UnknownPriceError } from '../src/cost.js';

const COSTS = { agentModel: 'gpt-6.1-terra', callerModel: 'gpt-4.1-mini', promptChars: 3_000 };

describe('Kosten einer Simulation', () => {
  it('rechnet als Höchstes ein Gespräch bis zum Abbruch nach 400 Nachrichten, in dem nur die KI spricht', () => {
    // Je Nachricht kommen 300 Zeichen Verlauf dazu. Ihre Nachrichten sind die teureren.
    const costs = costsOf(COSTS);
    const history = Array.from({ length: 402 }, (_v, i) => i * 300).reduce((a, b) => a + b, 0);
    const alone = costs.ofRun({ agent: 402, caller: 0, historyChars: history });
    const shared = costs.ofRun({ agent: 268, caller: 134, historyChars: (history * 2) / 3 });
    expect(costs.maxMicroUsd).toBeGreaterThanOrEqual(alone);
    expect(costs.maxMicroUsd).toBeGreaterThan(shared);
    expect(costs.maxMicroUsd).toBeLessThan(35_000_000);
  });

  it('bucht gezählte Nachrichten beider Seiten und die Bewertung', () => {
    expect(costsOf(COSTS).ofRun({ agent: 8, caller: 5, historyChars: 0 })).toBe(
      8 * 10_000 + 5 * 4_000 + 20_800,
    );
  });

  it('bucht bei unbekannter Länge das Höchste, bei bekannter nie weniger als gerechnet', () => {
    const costs = costsOf(COSTS);
    expect(costs.ofRun(undefined)).toBe(costs.maxMicroUsd);
    const endless = costs.ofRun({ agent: 402, caller: 402, historyChars: 60_000_000 });
    expect(endless).toBeGreaterThan(costs.maxMicroUsd);
  });

  it('bucht den Verlauf mit, den die KI bei jeder Nachricht noch einmal bekommt', () => {
    // Zusammen 12.000 Zeichen Verlauf: einmal 4.000 Token, also der Preis einer Nachricht.
    const costs = costsOf(COSTS);
    const short = { agent: 8, caller: 5, historyChars: 0 };
    expect(costs.ofRun({ ...short, historyChars: 12_000 }) - costs.ofRun(short)).toBe(10_000);
  });

  it('rechnet lange Anweisungen vorsichtig mit Aufschlag', () => {
    // 24.000 Zeichen sind vorsichtig geschätzt 8.000 Token, das Doppelte der freien 4.000.
    const long = costsOf({ ...COSTS, promptChars: 24_000 });
    expect(long.ofRun({ agent: 1, caller: 0, historyChars: 0 })).toBe(20_000 + 20_800);
  });

  it('kennt kein Modell ohne belegten Preis', () => {
    expect(() => costsOf({ ...COSTS, agentModel: 'gpt-unbekannt' })).toThrow(UnknownPriceError);
    expect(() => costsOf({ ...COSTS, callerModel: 'toString' })).toThrow(UnknownPriceError);
  });
});

describe('Obergrenze lesen', () => {
  it.each([
    ['35', 35_000_000],
    ['35,50', 35_500_000],
    ['0.5', 500_000],
  ])('liest %s', (text, microUsd) => {
    expect(parseUsd(text)).toBe(microUsd);
  });

  it.each([
    '',
    '0',
    '-5',
    '1e3',
    'viel',
    'Infinity',
    'NaN',
    '35 $',
    '1.000,00',
    '0,0000001',
    '1001',
  ])('lehnt „%s“ ab', (text) => {
    expect(parseUsd(text)).toBeUndefined();
  });

  it('zeigt Beträge aufgerundet, damit nichts billiger aussieht', () => {
    expect(formatUsd(4_020_800)).toBe('4,03 $');
    expect(formatUsd(120_000)).toBe('0,12 $');
  });
});
