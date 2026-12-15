import { describe, expect, it } from 'vitest';
import { pickBySpokenSize } from '../src/spoken-size.js';

// Erfundene Größen einer Karte; gewählt wird per Maß, wie die Spracherkennung es schreibt.
const named = (...names: string[]) => names.map((name) => ({ name }));
const PIZZA = named('26 cm', '32 cm');
const COLA = named('0,33 l', '1,0 l');
const WORDED = named('Klein (26 cm)', 'Groß (32 cm)');

describe('pickBySpokenSize', () => {
  it.each([
    [PIZZA, 'zweiunddreißig Zentimeter', '32 cm'],
    [PIZZA, 'Zweiunddreissig zentimeter.', '32 cm'],
    [PIZZA, 'sechsundzwanzig', '26 cm'],
    [PIZZA, '32cm', '32 cm'],
    [PIZZA, 'in 32 Zentimeter', '32 cm'],
    [PIZZA, 'eine mit zweiunddreißig Zentimetern', '32 cm'],
    [COLA, 'null Komma drei drei Liter', '0,33 l'],
    [COLA, 'null Komma dreiunddreißig Liter', '0,33 l'],
    [COLA, 'null dreiunddreißig', '0,33 l'],
    [COLA, '0.33 Liter', '0,33 l'],
    [COLA, 'dreihundertdreißig Milliliter', '0,33 l'],
    [COLA, 'ein Liter', '1,0 l'],
    [COLA, 'eins Komma null Liter', '1,0 l'],
    [named('0,5 l', '1,0 l'), 'einen halben Liter', '0,5 l'],
    [WORDED, 'zweiunddreißig Zentimeter', 'Groß (32 cm)'],
    [named('26', '32'), 'zweiunddreißig Zentimeter', '32'],
    [named('1.000 ml', '500 ml'), 'ein Liter', '1.000 ml'],
    [WORDED, 'die große mit zweiunddreißig Zentimeter', 'Groß (32 cm)'],
  ])('%j: „%s“ is %s', (sizes, spoken, expected) => {
    expect(pickBySpokenSize(sizes, spoken)?.name).toBe(expected);
  });

  it.each([
    [PIZZA, 'dreißig Zentimeter'],
    [PIZZA, 'zweiunddreißig Liter'],
    [PIZZA, 'sechsundzwanzig oder zweiunddreißig Zentimeter'],
    [PIZZA, 'eine'],
    [PIZZA, 'groß'],
    [PIZZA, ''],
    [PIZZA, 'zweiunddreißig Meter'],
    [WORDED, 'klein zweiunddreißig Zentimeter'],
    [named('Dünn 32 cm', 'Dick 32 cm'), 'zweiunddreißig Zentimeter'],
    [named('klein', 'groß'), 'zweiunddreißig Zentimeter'],
    [named('26 cm, 8 Stück', '32 cm'), 'acht'],
    // Eine andere oder unbekannte Einheit auf der Karte ist kein Treffer.
    [named('1 Flasche', '6 Flaschen'), 'ein Liter'],
    [named('6 Stück', '12 Stück'), 'sechs Liter'],
    [named('1 kg', '200 g'), '1 g'],
    [named('1 m', '2 m'), '1 cm'],
    // Eine zweite Größe mit demselben Maß bleibt eine Rückfrage, auch wenn ihr Name mehr Zahlen trägt.
    [named('26 cm', '26 cm (2 Personen)'), 'sechsundzwanzig'],
    // Eine kleine nackte Zahl ist eher die Menge.
    [named('1 l', '2 l'), 'zwei'],
    [PIZZA, '32 €'],
    [PIZZA, '32 %'],
    [named('1.000 ml', '500 ml'), '1 ml'],
  ])('%j: „%s“ is never guessed', (sizes, spoken) => {
    expect(pickBySpokenSize(sizes, spoken)).toBeNull();
  });
});
