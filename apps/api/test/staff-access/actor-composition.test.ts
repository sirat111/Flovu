import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Den Akteur einer Handlung hinter der Sitzung bildet allein `actorOf` (`apps/api/src/plugins/auth.ts`): Person
// `user:<id>`, Betreiber `operator:<id>` (ADR 0075 Punkt 3). Setzte eine Route ihn selbst zusammen, stünde eine
// Handlung des Betreibers als Person des Restaurants im Event-Log und ließe sich nie berichtigen (Regel 7). Geprüft
// wird der Quelltext: kein Text, der mit einem Akteur-Präfix beginnt.

const ROUTES_DIR = fileURLToPath(new URL('../../src/routes/', import.meta.url));

// Ein Text- oder Vorlagen-Literal, das mit einem Akteur-Präfix beginnt: `user:${…}`, 'operator:' + …, "device:…".
const COMPOSED_ACTOR = /[`'"](?:user|operator|device):/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

function composedActorLines(source: string): string[] {
  return source.split('\n').filter((line) => COMPOSED_ACTOR.test(line));
}

describe('actors in the routes', () => {
  it('the check finds an actor put together by hand', () => {
    for (const sample of [
      'const actor = `user:${auth.userId}`;',
      "const actor = 'operator:' + auth.accountId;",
      'actor: "device:" + id,',
    ]) {
      expect(composedActorLines(sample), sample).toEqual([sample]);
    }
    expect(composedActorLines('actor: actorOf(auth),')).toEqual([]);
  });

  it('no file under routes puts an actor together; actorOf does', () => {
    const files = sourceFiles(ROUTES_DIR);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) =>
      composedActorLines(readFileSync(file, 'utf8')).map((line) => `${file}: ${line.trim()}`),
    );
    expect(found).toEqual([]);
  });
});
