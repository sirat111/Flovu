// Merker „der letzte Lauf ist gescheitert“ als leere Datei im Sicherungsordner (wie ADR 0062 D5 keine Tabelle, denn
// die Sicherungsrolle schreibt nicht). Er übersteht einen Neustart: Sonst sähe der Dienst danach nur die frische Datei
// eines Laufs, der erst beim Aufräumen scheiterte, und stellte den offenen Alarm auf „gut“.
import { lstat, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const FAILURE_MARK_FILE = 'last-run.failed';

export type FailureMark = {
  set(): Promise<void>;
  clear(): Promise<void>;
  isSet(): Promise<boolean>;
};

const hasCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

export function fileFailureMark(dir: string): FailureMark {
  const path = join(dir, FAILURE_MARK_FILE);
  return {
    // Nur neu anlegen: Ist der Name ein Link, bliebe dessen Ziel sonst nicht heil.
    async set() {
      try {
        await writeFile(path, '', { mode: 0o600, flag: 'wx' });
      } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error;
      }
    },
    clear: () => rm(path, { force: true }),
    async isSet() {
      try {
        await lstat(path);
        return true;
      } catch (error) {
        if (hasCode(error, 'ENOENT')) return false;
        throw error;
      }
    },
  };
}
