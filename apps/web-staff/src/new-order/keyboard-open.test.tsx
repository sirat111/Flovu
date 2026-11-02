import { afterEach, describe, expect, it } from 'vitest';
import { isKeyboardOpen } from './keyboard-open';

// Gilt die Bildschirmtastatur als offen? Ja, wenn ein Eingabefeld den Fokus hat (ein Textfeld, eine
// Auswahl, ein Textbereich oder ein bearbeitbarer Bereich — kein Knopf, keine Ankreuz- oder Optionsbox)
// und die sichtbare Höhe unter 600 px liegt. Gemessen am Pilot-Tablet: installierte App ohne Tastatur
// ≈ 755 px hoch, mit Tastatur ≈ 400 px.

afterEach(() => {
  document.body.replaceChildren();
});

function mounted<E extends Element>(element: E): E {
  document.body.append(element);
  return element;
}

function input(type?: string): HTMLInputElement {
  const element = document.createElement('input');
  if (type !== undefined) element.type = type;
  return mounted(element);
}

function editable(value: string): HTMLDivElement {
  const element = document.createElement('div');
  element.setAttribute('contenteditable', value);
  return mounted(element);
}

describe('isKeyboardOpen: Grenze der sichtbaren Höhe', () => {
  it.each([
    { height: 400, open: true },
    { height: 599, open: true },
    { height: 599.5, open: true },
    { height: 600, open: false },
    { height: 755, open: false },
  ])('Suchfeld fokussiert, $height px hoch → $open', ({ height, open }) => {
    expect(isKeyboardOpen(input('search'), height)).toBe(open);
  });
});

describe('isKeyboardOpen: welches Element den Fokus hat (bei 400 px)', () => {
  it.each([
    { label: 'Textfeld ohne Typ', make: () => input() },
    { label: 'Textfeld', make: () => input('text') },
    { label: 'Suchfeld', make: () => input('search') },
    { label: 'Rufnummer', make: () => input('tel') },
    { label: 'Zahl', make: () => input('number') },
    { label: 'E-Mail', make: () => input('email') },
    { label: 'Textbereich', make: () => mounted(document.createElement('textarea')) },
    { label: 'Auswahl', make: () => mounted(document.createElement('select')) },
    { label: 'bearbeitbarer Bereich', make: () => editable('true') },
    { label: 'bearbeitbarer Bereich (leeres Attribut)', make: () => editable('') },
    { label: 'bearbeitbarer Bereich nur Klartext', make: () => editable('plaintext-only') },
  ])('$label zählt als Eingabefeld', ({ make }) => {
    expect(isKeyboardOpen(make(), 400)).toBe(true);
  });

  it.each([
    { label: 'Knopf', make: () => mounted(document.createElement('button')) },
    { label: 'Eingabe als Knopf', make: () => input('button') },
    { label: 'Absende-Eingabe', make: () => input('submit') },
    { label: 'Ankreuzbox', make: () => input('checkbox') },
    { label: 'Optionsfeld', make: () => input('radio') },
    { label: 'Link', make: () => mounted(document.createElement('a')) },
    { label: 'Überschrift', make: () => mounted(document.createElement('h1')) },
    { label: 'nicht bearbeitbarer Bereich', make: () => editable('false') },
    { label: 'Seitenkörper', make: () => document.body },
  ])('$label zählt nicht als Eingabefeld', ({ make }) => {
    expect(isKeyboardOpen(make(), 400)).toBe(false);
  });

  it('ohne fokussiertes Element ist die Tastatur nicht offen', () => {
    expect(isKeyboardOpen(null, 400)).toBe(false);
  });
});
