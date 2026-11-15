// Merkt sich jeden Container, den die Prüfung anlegt, damit ein Abbruch (Fehler, Frist, Strg+C, SIGTERM)
// nichts zurücklässt. Das Entfernen wird hereingereicht, damit die Logik ohne Docker testbar ist.
import { randomBytes } from 'node:crypto';

export function createContainerRegistry(remove) {
  const names = new Set();
  let stopped = false;
  return {
    newName: () => `fluvo-image-check-${randomBytes(6).toString('hex')}`,
    /** Vor jedem `docker run`: nach einem Signal entsteht kein neuer Container mehr. */
    track: (name) => {
      if (stopped) throw new Error('Abbruch von außen — kein neuer Container.');
      names.add(name);
    },
    release: (name) => {
      names.delete(name);
    },
    size: () => names.size,
    stop: () => {
      stopped = true;
    },
    stopped: () => stopped,
    /** Entfernt alle gemerkten Container; liefert die Namen, deren Entfernen scheiterte (sie bleiben gemerkt). */
    removeAll: async () => {
      const failed = [];
      for (const name of [...names]) {
        try {
          await remove(name);
          names.delete(name);
        } catch {
          failed.push(name);
        }
      }
      return failed;
    },
  };
}

/** Schlusszeilen und Exit-Code: Ein Container, der sich nicht entfernen ließ, ist ein Fehler. */
export function verdict({ target, failures, leftover, interrupted = false }) {
  const lines = leftover.map(
    (name) => `FEHLER Container ${name} ließ sich nicht entfernen — von Hand entfernen.`,
  );
  if (interrupted) {
    return { lines: [...lines, `Image (${target}): abgebrochen von außen.`], exitCode: 130 };
  }
  const total = failures + leftover.length;
  if (total === 0) return { lines: [`Image (${target}) bestanden.`], exitCode: 0 };
  return { lines: [...lines, `Image (${target}): ${total} Fehler.`], exitCode: 1 };
}
