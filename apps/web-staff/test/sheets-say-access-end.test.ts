import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Endet der Betreiber-Zugriff gleich, sagt es der offene Dialog selbst (`SheetAccessEnd`, meist über `SheetHead` oder
// `SheetHeadRow`). Ein neuer Dialog ohne sie bliebe stumm, und die Meldung der Seite läge über seinem Kopf.

const srcDir = fileURLToPath(new URL('../src', import.meta.url));

it('jeder Dialog trägt den Hinweis auf das nahe Ende des Betreiber-Zugriffs', () => {
  const dialogs = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /\.tsx$/.test(path) && !/\.test(?:-support)?\./.test(path))
    .map((path) => ({ path, code: readFileSync(`${srcDir}/${path}`, 'utf8') }))
    .map(({ path, code }) => ({
      path,
      // Als Eigenschaft im JSX, nicht als Suchmuster `[role="dialog"]`.
      drawn: code.match(/(?<!\[)\brole="(?:alert)?dialog"/g)?.length ?? 0,
      saying: code.match(/<Sheet(?:Head|HeadRow|AccessEnd)\b/g)?.length ?? 0,
    }))
    .filter(({ drawn }) => drawn > 0);

  expect(dialogs.length).toBeGreaterThan(15);
  expect(dialogs.filter(({ drawn, saying }) => saying < drawn)).toEqual([]);
});
