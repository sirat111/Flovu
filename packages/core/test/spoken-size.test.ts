import { describe, expect, it } from 'vitest';
import {
  pickBySizeName,
  pickBySizeWord,
  pickBySpokenSize,
  splitSpokenSize,
} from '../src/spoken-size.js';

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
    // Eine Rückfrage des Gastes ist keine Wahl.
    [PIZZA, 'zweiunddreißig Zentimeter?'],
  ])('%j: „%s“ is never guessed', (sizes, spoken) => {
    expect(pickBySpokenSize(sizes, spoken)).toBeNull();
  });
});

const THREE = named('26 cm', '32 cm', '40 cm');

describe('pickBySizeWord', () => {
  it.each([
    [PIZZA, 'die große', '32 cm'],
    [PIZZA, 'eine kleine', '26 cm'],
    [PIZZA, 'großen', '32 cm'],
    [PIZZA, 'gross', '32 cm'],
    [PIZZA, 'Die Große bitte', '32 cm'],
    [PIZZA, 'kleiner', '26 cm'],
    [PIZZA, 'die große, die große', '32 cm'],
    // Die Reihenfolge der Karte zählt nicht, nur das Maß.
    [named('32 cm', '26 cm'), 'die kleine', '26 cm'],
    [THREE, 'mittlere', '32 cm'],
    [THREE, 'die mittlere bitte', '32 cm'],
    [THREE, 'mittel', '32 cm'],
    [THREE, 'die kleine', '26 cm'],
    [THREE, 'die große', '40 cm'],
    [COLA, 'die große', '1,0 l'],
    // Verschiedene Einheiten derselben Dimension werden umgerechnet.
    [named('1 l', '500 ml'), 'die kleine', '500 ml'],
    // Trägt ein Name selbst ein Stufenwort, zählt der Name.
    [named('Party klein', 'Party groß'), 'die große', 'Party groß'],
    [WORDED, 'eine kleine', 'Klein (26 cm)'],
    [named('Groß (26 cm)', 'Riesig (32 cm)'), 'die große', 'Groß (26 cm)'],
    // Gesprächs-Füllwörter um das Stufenwort sagen nichts über die Größe.
    [PIZZA, 'ja, die große', '32 cm'],
    [PIZZA, 'dann die große', '32 cm'],
    [PIZZA, 'doch lieber die kleine', '26 cm'],
    [PIZZA, 'ich nehm die große', '32 cm'],
    [PIZZA, 'ähm, die große bitte', '32 cm'],
    [PIZZA, 'einmal groß', '32 cm'],
    [PIZZA, 'also die kleine', '26 cm'],
    [PIZZA, 'okay, ich hätte gerne eine große', '32 cm'],
    [THREE, 'mittlerem', '32 cm'],
    [THREE, 'einem mittlerem', '32 cm'],
    [THREE, 'ich möchte den mittleren', '32 cm'],
    // Bei genau zwei Größen meinen Grundform und Steigerung dieselbe.
    [PIZZA, 'kleiner bitte', '26 cm'],
    [PIZZA, 'die kleinere', '26 cm'],
    [PIZZA, 'größer', '32 cm'],
    [PIZZA, 'die größere', '32 cm'],
    [PIZZA, 'die größeren', '32 cm'],
    [WORDED, 'die größere', 'Groß (32 cm)'],
    // Wörter im Namen ohne Stufenwort ändern die Sortierung nach Maß nicht.
    [named('Normal 26 cm', 'Familie 40 cm'), 'die große', 'Familie 40 cm'],
    [named('Familie 40 cm', 'Normal 26 cm'), 'die kleine', 'Normal 26 cm'],
    [PIZZA, 'die kleine Größe', '26 cm'],
    [PIZZA, 'ich würde die große nehmen', '32 cm'],
    [PIZZA, 'eher die kleine', '26 cm'],
    [PIZZA, 'nur die kleine', '26 cm'],
    // „in“ und „als“ leiten eine Größe nur ein.
    [PIZZA, 'in klein', '26 cm'],
    [PIZZA, 'in groß bitte', '32 cm'],
    [PIZZA, 'als große', '32 cm'],
    [THREE, 'in klein', '26 cm'],
    [THREE, 'in der großen', '40 cm'],
    [THREE, 'in mittlerem', '32 cm'],
    // „in kleiner“ ist die gebeugte Grundform („in kleiner Größe“), keine Steigerung.
    [THREE, 'in kleiner', '26 cm'],
    [THREE, 'in kleiner bitte', '26 cm'],
    [THREE, 'in einer kleiner', '26 cm'],
    [named('Klein (26 cm)', 'Mittel (32 cm)', 'Groß (40 cm)'), 'in kleiner', 'Klein (26 cm)'],
  ])('%j: „%s“ is %s', (sizes, spoken, expected) => {
    expect(pickBySizeWord(sizes, spoken)?.name).toBe(expected);
  });

  it.each([
    [named('26 cm', '32 cm', '40 cm', '50 cm'), 'die große'],
    [named('32 cm'), 'groß'],
    [named('26 cm', '1 l'), 'groß'],
    [named('26', '32'), 'die große'],
    [named('26 cm', '26 cm'), 'groß'],
    [named('1 l', '1000 ml'), 'groß'],
    // „Flasche“ ist keine Einheit: kein Maß, nach dem sich sortieren ließe.
    [named('1 Flasche', '6 Flaschen'), 'die große'],
    [named('60 x 40 cm', '30 x 40 cm'), 'die große'],
    [named('26 cm, 8 Stück', '32 cm, 12 Stück'), 'die große'],
    [PIZZA, 'mittelgroß'],
    [PIZZA, 'mittel'],
    [PIZZA, 'die mittlere'],
    [PIZZA, 'nicht die große'],
    [PIZZA, 'klein groß'],
    [PIZZA, 'die große Margherita'],
    [PIZZA, 'zwei große'],
    [PIZZA, 'die große mit zweiunddreißig Zentimeter'],
    [PIZZA, 'die größte'],
    [PIZZA, 'die kleinste'],
    [PIZZA, 'normal'],
    [PIZZA, 'die'],
    [PIZZA, ''],
    [PIZZA, 'großartig'],
    // Ein Name mit Stufenwort schließt das Sortieren nach Maß aus, auch wenn er die gefragte Stufe nicht trägt.
    [named('Klein (20 cm)', 'Normal (26 cm)', '32 cm'), 'die große'],
    [named('Party groß', 'Party extra groß'), 'die große'],
    [WORDED, 'mittel'],
    // Ein Wort, das die Bedeutung kippen oder erweitern kann, verhindert den Treffer.
    [PIZZA, 'zu groß'],
    [PIZZA, 'zu klein'],
    [PIZZA, 'die ist zu groß'],
    [PIZZA, 'die große mit'],
    [PIZZA, 'nicht groß'],
    [PIZZA, 'keine große'],
    [PIZZA, 'keinen großen'],
    [PIZZA, 'kein großes'],
    [PIZZA, 'groß oder klein'],
    [PIZZA, 'groß und klein'],
    [PIZZA, 'statt der großen'],
    [PIZZA, 'von der großen'],
    [PIZZA, 'die große ohne'],
    [PIZZA, 'die große Pizza'],
    // Bei drei Größen kann die Steigerung „eine Nummer anders“ heißen.
    [THREE, 'kleiner'],
    [THREE, 'kleiner bitte'],
    [THREE, 'die kleinere'],
    [THREE, 'in kleinerer'],
    [THREE, 'in kleinere'],
    [THREE, 'kleiner als die große'],
    [THREE, 'größer'],
    [THREE, 'die größere'],
    [THREE, 'die größeren'],
    [named('Klein (26 cm)', 'Mittel (32 cm)', 'Groß (40 cm)'), 'die größere'],
    [named('Klein (26 cm)', 'Mittel (32 cm)', 'Groß (40 cm)'), 'kleiner'],
    [THREE, 'die größte'],
    [THREE, 'die kleinste'],
    // Trägt ein Name mehr als eine Stufe, ist offen, welche Größe ein Stufenwort meint.
    [named('Groß', 'Groß mit kleinem Salat'), 'die kleine'],
    [named('Groß', 'Groß mit kleinem Salat'), 'die große'],
    [named('Klein bis mittel (26 cm)', 'Groß (32 cm)'), 'mittel'],
    [named('Klein bis mittel (26 cm)', 'Groß (32 cm)'), 'die große'],
    // Eine Rückfrage des Gastes ist keine Wahl.
    [PIZZA, 'die große?'],
    [PIZZA, 'die große ?'],
    [PIZZA, 'die kleine Größe?'],
    // Füllwörter heben eine Verneinung nicht auf.
    [PIZZA, 'ich würde nicht die große nehmen'],
    [PIZZA, 'nur nicht die große'],
    [PIZZA, 'eher keine große'],
  ])('%j: „%s“ is never guessed', (sizes, spoken) => {
    expect(pickBySizeWord(sizes, spoken)).toBeNull();
  });
});

const PARTY = named('26 cm', '32 cm', 'Family', 'Party 60 x 40 cm');

describe('pickBySizeName', () => {
  it.each([
    [PARTY, 'die Party', 'Party 60 x 40 cm'],
    [PARTY, 'Partygröße', 'Party 60 x 40 cm'],
    [PARTY, 'die Partygröße bitte', 'Party 60 x 40 cm'],
    [PARTY, 'in der Party-Größe', 'Party 60 x 40 cm'],
    [PARTY, 'Party Größe', 'Party 60 x 40 cm'],
    [PARTY, 'Partypizza', 'Party 60 x 40 cm'],
    [PARTY, 'eine Party Pizza', 'Party 60 x 40 cm'],
    [PARTY, 'ja, dann die Party', 'Party 60 x 40 cm'],
    [PARTY, 'die Family', 'Family'],
    [PARTY, 'Familygröße', 'Family'],
    [PARTY, 'Familiengröße', 'Family'],
    [PARTY, 'die Familienpizza', 'Family'],
    [named('Normal', 'Familie'), 'die Family', 'Familie'],
    [named('Normal', 'Familie'), 'die normale', 'Normal'],
    [named('Normal', 'Familie'), 'die normale Größe', 'Normal'],
    [named('Pizza', 'Blech'), 'das Blech', 'Blech'],
    // Zwei Kantenlängen, in jeder Reihenfolge und Schreibweise.
    [PARTY, 'sechzig mal vierzig', 'Party 60 x 40 cm'],
    [PARTY, 'vierzig mal sechzig Zentimeter', 'Party 60 x 40 cm'],
    [PARTY, '60 x 40', 'Party 60 x 40 cm'],
    [PARTY, '60x40 cm', 'Party 60 x 40 cm'],
    [PARTY, 'die Party sechzig mal vierzig', 'Party 60 x 40 cm'],
    [named('30x40', '60x40'), 'dreißig mal vierzig', '30x40'],
  ])('%j: „%s“ is %s', (sizes, spoken, expected) => {
    expect(pickBySizeName(sizes, spoken)?.name).toBe(expected);
  });

  it.each([
    [PARTY, ''],
    [PARTY, 'die'],
    [PARTY, 'die Größe'],
    [PARTY, 'Pizza'],
    [PARTY, 'nicht die Party'],
    [PARTY, 'keine Party'],
    [PARTY, 'Party oder Family'],
    [PARTY, 'die Party mit Salami'],
    [PARTY, 'die Party?'],
    [PARTY, 'zwei Party'],
    [PARTY, 'fünfzig mal vierzig'],
    [PARTY, 'Riesengröße'],
    [PARTY, 'die Family sechzig mal vierzig'],
    [named('Party klein', 'Party groß'), 'die Party'],
    [named('60 x 40 cm dünn', '60 x 40 cm dick'), 'sechzig mal vierzig'],
    // Stufen und Steigerungen entscheidet `pickBySizeWord`, nie der Name allein.
    [named('Klein (26 cm)', 'Mittel (32 cm)', 'Groß (40 cm)'), 'kleiner'],
    [named('Klein (26 cm)', 'Groß (32 cm)'), 'zu groß'],
    [named('Klein (26 cm)', 'Groß (32 cm)'), 'nicht groß'],
  ])('%j: „%s“ is never guessed', (sizes, spoken) => {
    expect(pickBySizeName(sizes, spoken)).toBeNull();
  });
});

// Schickt die KI die Größe im Namen mit („Pizza Tonno in klein“), werden beide getrennt.
describe('splitSpokenSize', () => {
  it.each([
    ['Pizza Tonno in klein', 'Pizza Tonno', 'in klein'],
    ['Pisek Tuno in kleiner', 'Pisek Tuno', 'in kleiner'],
    ['Pizza Tonno groß', 'Pizza Tonno', 'groß'],
    ['Pizza Tonno als große bitte', 'Pizza Tonno', 'als große bitte'],
    ['Pizza Tonno, die kleine', 'Pizza Tonno', 'die kleine'],
    ['Pizza Tonno in der kleinen Größe', 'Pizza Tonno', 'in der kleinen Größe'],
    ['eine kleine Pizza Tonno', 'Pizza Tonno', 'eine kleine'],
    ['große Tonno', 'Tonno', 'große'],
  ])('„%s“ is „%s“ in „%s“', (query, name, size) => {
    expect(splitSpokenSize(query)).toEqual({ query: name, size });
  });

  it.each([
    'Pizza Tonno',
    'Pizza Tonno mit kleinem Salat',
    'in klein',
    'die große',
    'klein',
    '',
    'Pizza Tonno in',
    'Pizza Tonno nicht groß',
    'kleine Pizza Tonno groß',
  ])('„%s“ carries no size to split off', (query) => {
    expect(splitSpokenSize(query)).toBeUndefined();
  });
});
