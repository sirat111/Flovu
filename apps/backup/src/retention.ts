// Aufräumen im Sicherungsordner des Containers. Am zweiten Ort räumt der Container nichts weg: Dort
// darf er nur anlegen, die Ablaufregel setzt der Betreiber mit eigenem Zugang (ADR 0059 Frage 8).
import { parseBackupName, parsePartialName } from './names.ts';

export type RetentionLimits = { keepSeconds: number; maxSeconds: number };

export function filesToRemove(
  names: readonly string[],
  database: string,
  now: Date,
  limits: RetentionLimits,
): string[] {
  const ageSeconds = (at: Date): number => (now.getTime() - at.getTime()) / 1000;
  const finished = names.flatMap((name) => {
    const at = parseBackupName(name, database);
    return at === undefined ? [] : [{ name, at }];
  });
  // Die jüngste fertige Sicherung bleibt über die Aufbewahrung hinaus: Nach einer längeren Störung
  // stünde der Server sonst ohne jede da. Über die Höchstdauer (Q10) hinaus bleibt keine.
  const youngest = finished.reduce<{ name: string; at: Date } | undefined>(
    (best, entry) => (best === undefined || entry.at > best.at ? entry : best),
    undefined,
  );
  const expired = finished
    .filter((entry) =>
      entry === youngest
        ? ageSeconds(entry.at) > limits.maxSeconds
        : ageSeconds(entry.at) > limits.keepSeconds,
    )
    .map((entry) => entry.name);
  // Reste abgebrochener Läufe dieser Datenbank sind nie eine gültige Sicherung.
  const partials = names.filter((name) => parsePartialName(name, database) !== undefined);
  return [...expired, ...partials];
}
