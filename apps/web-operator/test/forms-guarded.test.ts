import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FORMS } from './unsaved-app';

// Getipptes geht in der Betreiber-App nicht ohne Frage verloren: Jedes Formular steht in dem einen Rahmen `InputForm`,
// auch ein neues, jeder Seitenwechsel geht über den Router, der vorher fragt, und gespeichert wird nur über `runSave`, das
// den Ausgang weitersagt. Der Text des Codes genügt dafür; ob ein Formular seine Änderungen richtig meldet, prüft
// `src/unsaved-input.test.tsx` für jeden Fall aus `unsaved-app.tsx`.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const FRAME = 'InputForm.tsx';
const ROUTER = 'router.tsx';

// Ohne Rahmen, mit Grund: Von der Anmelde-Seite führt in der App kein Weg weg.
const SIGN_IN = 'SignInPage.tsx';
// Zeichnen nur ein einzelnes Feld; das Formular darum herum ist woanders.
const SINGLE_FIELDS = ['areas/price-list/Field.tsx', 'fields.tsx'];

// Schreibende Aufrufe ohne `runSave`, mit Grund: An- und Abmelden speichert nichts, und das Einmal-Ticket zeigt keine Seite.
const NOT_A_SAVE = ['signIn', 'signOut', 'requestEntry'];

interface Source {
  readonly path: string;
  readonly code: string;
}

const drawsForm = (code: string) => /<form\b/.test(code);
const usesFrame = (code: string) => /<InputForm\b/.test(code);
const hasInput = (code: string) =>
  /<(?:input|select|textarea|\w*Field)\b|\brole="(?:checkbox|radio|switch|textbox|combobox)"|\bcontentEditable\b/.test(
    code,
  );
const changesPage = (code: string) =>
  /\b(?:pushState|replaceState)\(|\bhistory\.(?:back|forward|go)\(|\blocation\.(?:assign|replace|reload)\(|\blocation(?:\.href)? = /.test(
    code,
  );

// Was an einer Datei fehlt; leer: nichts.
function faultsOf({ path, code }: Source): string[] {
  const faults: string[] = [];
  if (path !== ROUTER && changesPage(code)) faults.push(`${path}: Seitenwechsel am Router vorbei`);
  if (path === FRAME || path === SIGN_IN || SINGLE_FIELDS.includes(path)) return faults;
  if (drawsForm(code)) faults.push(`${path}: Formular ohne InputForm`);
  else if (hasInput(code) && !usesFrame(code)) faults.push(`${path}: Eingabe ohne InputForm`);
  if (/\bchanged=\{false\}/.test(code)) faults.push(`${path}: meldet nie eine Änderung`);
  return faults;
}

// Namen der Funktionen, die etwas an den Server schicken, das er behält.
const writersIn = (code: string): string[] =>
  code
    .split(/^export (?=(?:async )?function )/m)
    .filter((part) => /\bmethod: '(?:POST|PUT|PATCH|DELETE)'/.test(part))
    .map((part) => /function (\w+)/.exec(part)?.[1] ?? 'unbekannt')
    .filter((name) => !NOT_A_SAVE.includes(name));

// Aufrufe dieser Funktionen, die nicht unmittelbar in `runSave` stehen.
const unwatchedCalls = (code: string, writer: string): number =>
  code
    .replaceAll(`runSave(attempts, () => ${writer}(`, '')
    .split(new RegExp(`(?<!function )\\b${writer}\\(`)).length - 1;

const files: readonly Source[] = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\./.test(path))
  .map((path) => ({ path, code: readFileSync(`${srcDir}/${path}`, 'utf8') }));

describe('Formulare der Betreiber-App', () => {
  it('stehen alle im gemeinsamen Rahmen, und jeder Seitenwechsel geht über den Router', () => {
    expect(files.flatMap(faultsOf)).toEqual([]);
  });

  // Kommt eins dazu, in `test/unsaved-app.tsx` als Fall ergänzen: Dann prüft `src/unsaved-input.test.tsx` jeden Weg
  // hinaus.
  it('haben alle einen Fall, der jeden Weg hinaus prüft', () => {
    const framed = files.filter(({ path, code }) => path !== FRAME && usesFrame(code));
    expect(framed.map(({ path }) => path).sort()).toEqual(FORMS.map(({ file }) => file).sort());
  });

  it('speichern nur über `runSave`', () => {
    const writers = files.flatMap(({ code }) => writersIn(code));
    expect(writers.sort()).toEqual(['appendContract', 'createVersion']);
    const unwatched = files.filter(({ code }) =>
      writers.some((writer) => unwatchedCalls(code, writer) > 0),
    );
    expect(unwatched.map(({ path }) => path)).toEqual([]);
  });
});

describe('Die Prüfung selbst', () => {
  const check = (code: string) => faultsOf({ path: 'areas/neu/Neu.tsx', code });

  it.each([
    ['ein Formular ohne Rahmen', '<form onSubmit={send}><input /></form>'],
    ['ein Feld ganz ohne Formular', '<div><Field id="a" /></div>'],
    ['eine Auswahl ohne Formular', '<select value={value} />'],
    ['ein eigenes Kästchen ohne Formular', '<button role="checkbox" aria-checked />'],
    ['Eingaben, die nie als geändert gelten', '<InputForm changed={false}><input /></InputForm>'],
    ['einen Seitenwechsel am Router vorbei', "window.history.pushState(null, '', '/kunden');"],
    ['ein Neuladen über die Adresse', "window.location.href = '/kunden';"],
  ])('findet %s', (_, code) => {
    expect(check(code)).toHaveLength(1);
  });

  it.each([
    ['ein Formular im Rahmen', '<InputForm changed={changed}><Field id="a" /></InputForm>'],
    ['eine Seite ohne Eingabe', '<p>Kunde</p>'],
    ['das Formular für das Ticket', "document.createElement('form')"],
    ['das Lesen der Adresse', 'return window.location.pathname;'],
  ])('lässt %s durch', (_, code) => {
    expect(check(code)).toEqual([]);
  });

  it('findet ein Speichern an `runSave` vorbei', () => {
    const api =
      "export async function save(body: Body) {\n  return send('/x', { method: 'POST' });\n}\n";
    expect(writersIn(api)).toEqual(['save']);
    expect(writersIn(api.replace('POST', 'GET'))).toEqual([]);
    expect(unwatchedCalls(api, 'save')).toBe(0);
    expect(unwatchedCalls('await runSave(attempts, () => save(body));', 'save')).toBe(0);
    expect(unwatchedCalls('await save(body);', 'save')).toBe(1);
  });
});
