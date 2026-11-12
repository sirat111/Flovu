import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { planMenuImport } from '@fluvo/core';
import { ImportSheetSchema, type MenuImportFiles, type MenuImportPlan } from '@fluvo/schemas';

// Die Vorlage im Repo als Testdaten: eine erfundene „Testpizzeria", gespeichert wie Excel „CSV UTF-8".
const TEMPLATE = new URL('../../../../docs/vorlagen/speisekarte-import/', import.meta.url);

export function templateFiles(): MenuImportFiles {
  return Object.fromEntries(
    ImportSheetSchema.options.map((sheet) => [
      sheet,
      new Uint8Array(readFileSync(fileURLToPath(new URL(sheet, TEMPLATE)))),
    ]),
  );
}

export function templatePlan(): MenuImportPlan {
  const result = planMenuImport(templateFiles());
  if (!result.ok) throw new Error('Testaufbau: Die Vorlage hat Fehler');
  return result.plan;
}
