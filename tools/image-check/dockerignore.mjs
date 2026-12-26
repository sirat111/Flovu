// Kleiner Nachbau der .dockerignore-Auswertung von Docker, nur für den Abgleich im Einheitstest: Gilt für
// eine Datei die letzte Regel, die sie oder einen ihrer Ordner trifft; `!` gibt frei.
//
// Abgedeckt: `*` (ein Ordner), `**` (beliebig viele Ordner), `?`, Zeichenklassen `[…]`, Kommentare und
// Leerzeilen. Nicht abgedeckt: Maskieren mit `\`, führendes `/` oder `./`, `..`, Windows-Trenner und
// `[!…]`-Negation — die .dockerignore von fluvo nutzt nichts davon.

/** @param {string} glob */
function globToRegExp(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        source += '(?:.*/)?';
        i += 2;
      } else {
        source += '.*';
        i += 1;
      }
    } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1);
      source += glob.slice(i, end + 1);
      i = end;
    } else source += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

/**
 * Regeln in Reihenfolge: `{ free, pattern }`.
 * @param {string} text
 */
export function parseDockerignore(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const free = line.startsWith('!');
      return { free, pattern: globToRegExp(free ? line.slice(1) : line) };
    });
}

/**
 * Gelangt die Datei (Pfad relativ zum Bau-Kontext, mit `/`) in den Bau?
 * @param {{ free: boolean, pattern: RegExp }[]} rules
 * @param {string} path
 */
export function isSentToBuild(rules, path) {
  const segments = path.split('/');
  const candidates = segments.map((_, i) => segments.slice(0, i + 1).join('/'));
  let sent = true;
  for (const rule of rules) {
    if (candidates.some((candidate) => rule.pattern.test(candidate))) sent = rule.free;
  }
  return sent;
}
