import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Eine neue App-Fassung auf dem Server: Die gebaute `sw.js` bekommt andere Bytes. Der Server gibt die verdichtete Fassung
// neben der Datei heraus, sobald es sie gibt; sie müssen deshalb mit weg, sonst käme weiter die alte an.

const SW_FILE = fileURLToPath(new URL('../apps/web-staff/dist/sw.js', import.meta.url));
const WORKER_FILES = [SW_FILE, `${SW_FILE}.br`, `${SW_FILE}.gz`];

export interface WorkerFile {
  readonly deployNewVersion: () => void;
  readonly remove: () => void;
  // Nach jedem Test: wieder wie gebaut.
  readonly restore: () => void;
}

export function readBuiltWorker(): WorkerFile {
  const built = WORKER_FILES.map((file) => ({ file, content: readFileSync(file) }));
  const remove = () => {
    for (const { file } of built) rmSync(file, { force: true });
  };
  return {
    remove,
    deployNewVersion: () => {
      const plain = readFileSync(SW_FILE, 'utf8');
      remove();
      writeFileSync(SW_FILE, `${plain}\n// neue Fassung ${String(Date.now())}\n`);
    },
    restore: () => {
      for (const { file, content } of built) writeFileSync(file, content);
    },
  };
}
