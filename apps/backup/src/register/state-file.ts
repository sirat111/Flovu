// Der Boden des Schiebers als Datei im Sicherungsordner (ADR 0066 Abschnitt 7; wie ADR 0062 D5 keine Tabelle, denn die
// Sicherungsrolle schreibt nicht). Neu geschrieben über eine Zwischendatei und Umbenennen: Nach einem Abbruch liegt der
// alte oder der neue Stand da, nie ein halber. Die Datei enthält nur Nummer und Objektnamen.
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isRegisterObjectName } from './entry.ts';
import type { FloorState, RegisterStateStore } from './push.ts';

export const REGISTER_STATE_FILE = 'deletion-register.state';
const TEMPORARY_SUFFIX = '.next';

const FloorStateSchema = z
  .object({
    seq: z.string().regex(/^[1-9]\d{0,18}$/),
    name: z.string().refine(isRegisterObjectName),
  })
  .strict();

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

export function fileStateStore(dir: string): RegisterStateStore {
  const path = join(dir, REGISTER_STATE_FILE);
  return {
    async read() {
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        if (isMissing(error)) return 'missing';
        // Unlesbar: wie kaputt — der Schieber beginnt von vorn.
        return 'invalid';
      }
      try {
        const parsed = FloorStateSchema.safeParse(JSON.parse(text));
        return parsed.success ? parsed.data : 'invalid';
      } catch {
        // Kein JSON: kaputt.
        return 'invalid';
      }
    },
    async write(state: FloorState) {
      const next = `${path}${TEMPORARY_SUFFIX}`;
      await rm(next, { force: true });
      await writeFile(next, `${JSON.stringify({ seq: state.seq, name: state.name })}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
      await rename(next, path);
    },
  };
}
