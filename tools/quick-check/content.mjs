// Verbotene Inhalte in dem, was sich geändert hat, nach denselben Regeln wie die Schreib-Sperren. Die sehen nur, was
// die Schreib-Werkzeuge der Agenten schreiben, nicht `echo >`, `sed -i` oder ein Skript.
import { findSecrets } from '../../.claude/hooks/lib.mjs';
import { codeFindings, isCodeFile } from '../../.claude/hooks/lib/code-patterns.mjs';
import { forbiddenContent, forbiddenFile } from '../../.claude/hooks/lib/forbidden-content.mjs';

// Logs, `console` und Geld zählen nur im ausgelieferten Code. Werkzeuge für Entwickler sprechen über die Konsole, und
// Tests arbeiten mit erfundenen Personen: An 60 früheren Änderungen waren diese Treffer durchweg Fehlalarm.
/** @param {string} path */
const isShipped = (path) =>
  /^(?:apps|packages)\//.test(path) &&
  isCodeFile(path) &&
  !/(?:^|\/)(?:test|e2e|__fixtures__)\/|\.(?:test|spec)\.[^/]+$/.test(path);

/** @param {import('./changes.mjs').ChangedText} file */
function patternsIn({ path, lines, added }) {
  if (!isShipped(path)) return [];
  /** @param {{ line: number, endLine: number }} finding */
  const isNew = ({ line, endLine }) => {
    for (let n = line; n <= endLine; n += 1) if (added.has(n)) return true;
    return false;
  };
  return codeFindings(path, lines)
    .filter(isNew)
    .map(({ line, reason }) => `${path}:${line} — ${reason}`);
}

/**
 * Funde in geänderten Dateien (aus `changedContent`). Stellen, die schon in `main` stehen, zählen nicht.
 * @param {import('./changes.mjs').ChangedText[]} files
 */
export function contentFindings(files) {
  return files.flatMap((file) => {
    const fresh = file.lines.filter((_, i) => file.added.has(i + 1)).join('\n');
    const reasons = [
      forbiddenFile(file.path) ?? [],
      forbiddenContent(file.path, fresh, {
        wholeFile: file.isNew && !file.path.includes('/__fixtures__/'),
      }),
    ].flat();
    return [...reasons.map((reason) => `${file.path} — ${reason}`), ...patternsIn(file)];
  });
}

/** @param {string} text */
const secretsIn = (text) =>
  findSecrets(text).map(
    (name) =>
      `${name} erkannt. Beim Anbieter erneuern. Den Commit neu anlegen: Ein weiterer Commit, der ihn entfernt, reicht nicht.`,
  );

/**
 * Schlüssel in Nachrichten von Commits und Tags (aus `pushedMessages`).
 * @param {{ source: string, text: string }[]} messages
 */
export const messageFindings = (messages) =>
  messages.flatMap(({ source, text }) =>
    secretsIn(text).map((reason) => `Nachricht von ${source} — ${reason}`),
  );

/**
 * Schlüssel und verbotene Dateien in einzelnen Commits (aus `commitAdditions`).
 * @param {{ commit: string, path: string, text: string }[]} additions
 */
export function commitFindings(additions) {
  return additions.flatMap(({ commit, path, text }) =>
    [forbiddenFile(path) ?? [], secretsIn(text)]
      .flat()
      .map((reason) => `${path} im Commit ${commit} — ${reason}`),
  );
}
