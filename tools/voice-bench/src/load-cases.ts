import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { BenchCasesSchema, type BenchCase } from './case-schema.js';

export class CasesInvalidError extends Error {
  override readonly name = 'CasesInvalidError';
}

function readJson(directory: string, name: string): unknown {
  try {
    return JSON.parse(readFileSync(join(directory, name), 'utf8'));
  } catch (error: unknown) {
    throw new CasesInvalidError(`${name}: nicht lesbar`, { cause: error });
  }
}

// Alle Fälle eines Ordners: je Datei eine Liste, die Dateien nach Namen. Der erste Fall ist auch der, mit dem ein echter
// Lauf sich vortastet.
export function loadCases(directory: string): readonly BenchCase[] {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const all = files.flatMap((name): BenchCase[] => {
    const parsed = BenchCasesSchema.safeParse(readJson(directory, name));
    if (parsed.success) return parsed.data;
    throw new CasesInvalidError(`${name}: ${z.prettifyError(parsed.error)}`);
  });
  const ids = all.map((benchCase) => benchCase.id);
  const twice = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (twice.length > 0) throw new CasesInvalidError(`doppelt: ${twice.join(', ')}`);
  return all;
}
