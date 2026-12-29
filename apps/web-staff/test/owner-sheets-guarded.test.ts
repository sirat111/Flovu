import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Getipptes geht im Inhaber-Bereich nicht verloren: Jedes Blatt dort schließt über den einen Baustein
// `useUnsavedGuard`, auch ein neues. Der Text des Codes genügt dafür; ob ein Blatt seine Änderungen richtig meldet, prüft
// `src/owner/unsaved-input.sheets.test.tsx`, und jedes Eingabe-Blatt aus der Liste unten gehört auch dorthin.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));
const GUARD_FILE = 'owner/use-unsaved-guard.tsx';

interface Part {
  readonly path: string;
  readonly name: string;
  readonly code: string;
  // Alle obersten Funktionen derselben Datei.
  readonly siblings: readonly string[];
}

// Die obersten Funktionen einer Datei, jede bis zur nächsten.
function partsOf(path: string, source: string): Part[] {
  const starts = [
    ...source.matchAll(
      /^(?:export )?(?:default )?(?:async )?(?:function|const) (\w+)(?=[^\n]*\()/gm,
    ),
  ];
  const siblings = starts.map((match) => match[1] ?? '');
  return starts.map((match, n) => ({
    path,
    name: match[1] ?? '',
    code: source.slice(match.index, starts[n + 1]?.index ?? source.length),
    siblings,
  }));
}

// `role="dialog"` als Eigenschaft im JSX, nicht als Suchmuster `[role="dialog"]`.
const drawsLayer = (code: string) => /(?<!\[)\brole="(?:alert)?dialog"/.test(code);
const hasInput = (code: string) =>
  /<(?:input|textarea|select|\w*Field|ChoiceChips)\b|\bonChange=|\baria-pressed=/.test(code);
const usesHook = (code: string) => /\buseUnsavedGuard\(/.test(code);
// Ein Rahmen, der den Baustein von seinem Aufrufer verlangt.
const demandsGuard = (code: string) => /\breadonly unsaved: UnsavedGuard;/.test(code);
const saysNeverChanged = (code: string) =>
  /useUnsavedGuard\(\{(?:[^{}]*,)?\s*dirty: false\b/.test(code) ||
  /\b(?:dirty|changed)=\{false\}/.test(code);

// Was an einem Blatt fehlt; leer: nichts. `foreign`: Blätter von außerhalb des Inhaber-Bereichs, je Name mit der Angabe,
// ob man darin etwas eingibt.
function faultsOf(part: Part, foreign: ReadonlyMap<string, { readonly input: boolean }>): string[] {
  if (part.path === GUARD_FILE) return [];
  const where = `${part.path} ${part.name}`;
  const faults: string[] = [];
  if (drawsLayer(part.code) && !usesHook(part.code) && !demandsGuard(part.code)) {
    faults.push(`${where}: Blatt ohne useUnsavedGuard`);
  }
  for (const [name, { input }] of foreign) {
    const drawn = new RegExp(`<${name}\\b`).test(part.code) && !part.siblings.includes(name);
    if (!drawn || usesHook(part.code)) continue;
    if (input) faults.push(`${where}: ${name} ohne useUnsavedGuard`);
    else if (!/\buseOwnerSheetEntry\(/.test(part.code)) {
      faults.push(`${where}: ${name} ohne Eintrag für die Zurück-Taste`);
    }
  }
  if (hasInput(part.code) && saysNeverChanged(part.code)) {
    faults.push(`${where}: hat Eingaben, meldet aber nie eine Änderung`);
  }
  return faults;
}

const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .map((path) => path.replaceAll('\\', '/'))
  .filter((path) => /\.tsx?$/.test(path) && !/\.test(?:-support)?\./.test(path))
  .map((path) => ({ path, code: readFileSync(`${srcDir}/${path}`, 'utf8') }));
const parts = files.flatMap(({ path, code }) => partsOf(path, code));
const owner = parts.filter(({ path }) => path.startsWith('owner/'));
const foreignLayers = new Map(
  parts
    .filter(({ path, code }) => !path.startsWith('owner/') && drawsLayer(code))
    .map(({ name, code }) => [name, { input: hasInput(code) }] as const),
);

describe('Blätter im Inhaber-Bereich', () => {
  it('schließen alle über den einen Baustein', () => {
    expect(owner.flatMap((part) => faultsOf(part, foreignLayers))).toEqual([]);
  });

  // Kommt eins dazu, hier eintragen und in `unsaved-input.sheets.test.tsx` jeden Weg hinaus prüfen.
  it('mit Eingaben sind genau diese', () => {
    const withInput = owner
      .filter(({ path, code }) => path !== GUARD_FILE && usesHook(code) && !saysNeverChanged(code))
      .map(({ name }) => name);
    expect(withInput.sort()).toEqual([
      'ArchivedPriceSheetBody',
      'EditStep',
      'EndReasonSheet',
      'IngredientsSheetBody',
      'NameListSheetBody',
      'NewDeviceSheet',
      'NewItemSheetBody',
      'NewPersonSheet',
      'OfferSheet',
      'OwnerHoursPage',
      'OwnerZonesPage',
      'PinSheet',
      'ReopenDaySheetBody',
    ]);
  });

  // Ein zweiter Hörer schlösse das Blatt an der Rückfrage vorbei. Die Suche leert bei Escape nur sich selbst.
  it('überlassen Escape dem Baustein', () => {
    const own = files.filter(
      ({ path, code }) => path.startsWith('owner/') && /'Escape'/.test(code),
    );
    expect(own.map(({ path }) => path).sort()).toEqual(['owner/OfferSearch.tsx', GUARD_FILE]);
  });
});

describe('Die Prüfung selbst', () => {
  const foreign = new Map([
    ['NoteSheet', { input: true }],
    ['AskDialog', { input: false }],
  ]);
  const check = (body: string) =>
    partsOf('owner/New.tsx', `export function NewSheet() {\n${body}\n}\n`).flatMap((part) =>
      faultsOf(part, foreign),
    );

  it.each([
    ['ein eigenes Blatt ohne Baustein', '<div\n role="dialog"\n><input /></div>'],
    ['ein eigenes Blatt mit Rückfrage-Rolle', '<div role="alertdialog" />'],
    ['ein fremdes Blatt mit Eingabe', 'useOwnerSheetEntry(true, onBack); <NoteSheet />'],
    ['eine fremde Rückfrage ohne Zurück-Taste', '<AskDialog />'],
    [
      'Eingaben, die nie als geändert gelten',
      'useUnsavedGuard({ dirty: false, onClose }); <div role="dialog"><input /></div>',
    ],
    [
      'dasselbe mit anderer Reihenfolge',
      'useUnsavedGuard({ onClose, dirty: false }); <div role="dialog"><NameField /></div>',
    ],
    ['dasselbe über einen Rahmen', '<OfferSheet changed={false}><input /></OfferSheet>'],
  ])('findet %s', (_, body) => {
    expect(check(body)).toHaveLength(1);
  });

  it.each([
    ['ein Blatt mit Baustein', 'useUnsavedGuard({ dirty, onClose }); <div role="dialog"><input />'],
    ['eine Rückfrage ohne Eingabe', 'useUnsavedGuard({ dirty: false, onClose }); <AskDialog />'],
    ['ein Suchmuster', `node.closest('[role="dialog"]')`],
  ])('lässt %s durch', (_, body) => {
    expect(check(body)).toEqual([]);
  });

  it('kennt die Blätter außerhalb des Inhaber-Bereichs', () => {
    expect(foreignLayers.get('CancelSheet')).toEqual({ input: true });
    expect(foreignLayers.get('ConfirmAdvanceDialog')).toEqual({ input: false });
  });
});
