import { describe, expect, it } from 'vitest';
import { mayChooseCombos } from '../src/combo-choice.js';

// Wer eine Kombi waehlen darf, entscheidet allein die Akteur-Art, nie der Kanal (Regel 3): Personal, Telefon-KI und
// der Betreiber, der im Betrieb eines Restaurants handelt (ADR 0075 Punkt 3); eine Kombi ist ein Preis der Karte, kein
// Rabatt. System, ein Geraet und ein fehlender oder ungueltiger Akteur nie. Erfundene IDs.

const OPERATOR = 'operator:0b0b0b0b-0000-4000-8000-000000000301';
const STAFF = 'user:0a0a0a0a-0000-4000-8000-000000000301';
const DEVICE = 'device:0d0d0d0d-0000-4000-8000-000000000301';

describe('mayChooseCombos', () => {
  it('lets the operator choose a combo', () => {
    expect(mayChooseCombos(OPERATOR)).toBe(true);
  });

  it('lets the operator choose a combo whatever the case of the account id', () => {
    expect(mayChooseCombos(OPERATOR.toUpperCase().replace('OPERATOR:', 'operator:'))).toBe(true);
  });

  it.each([
    ['a staff member', STAFF],
    ['the voice agent', 'voice'],
  ])('lets %s choose a combo', (_name, actor) => {
    expect(mayChooseCombos(actor)).toBe(true);
  });

  it.each([
    ['the system', 'system'],
    ['a device', DEVICE],
    // Die Website ist ein eigener Akteur, der weniger darf als eine Person (ADR 0081 Punkt 1).
    ['the website', 'website'],
    ['no actor', undefined],
    ['an operator without an account id', 'operator:'],
    ['an operator with a malformed account id', 'operator:betreiber'],
  ])('guard: still refuses %s', (_name, actor) => {
    expect(mayChooseCombos(actor)).toBe(false);
  });
});
