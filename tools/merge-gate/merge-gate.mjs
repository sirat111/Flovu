// Vorab-Entscheidung und Torprüfung der Abläufe ci.yml und e2e.yml. GitHub kann eine Prüfung nur dann zur
// Pflicht machen, wenn sie an jedem Pull Request ein Ergebnis liefert. Deshalb starten beide Abläufe immer;
// was früher ihr Pfadfilter entschied, entscheidet jetzt `decideRuns`, und `gateVerdict` fasst das Ergebnis
// zu der einen Prüfung zusammen, die GitHub verlangt. Im Zweifel läuft die Prüfung.
import { readFileSync } from 'node:fs';

// Wann der Browser-Lauf an einem Pull Request läuft, Muster wie in Pfadfiltern von GitHub. Er dauert rund eine
// halbe Stunde und läuft sonst wöchentlich; an Pull Requests nur bei dem, was er unmittelbar prüft. So kommt
// eine neue Playwright-Fassung (auch von Dependabot) nie ohne passenden Browser auf main.
export const E2E_PATHS = Object.freeze([
  'pnpm-lock.yaml',
  '**/package.json',
  'playwright.config.ts',
  'e2e/**',
  'tools/e2e/**',
  // Die Oberfläche, die die Specs durchklicken; ein Bruch dort fiel sonst erst im Wochenlauf auf.
  'apps/web-staff/**',
  // Die Betreiber-App: Der Lauf baut sie und schaltet den Betreiber-Bereich immer ein; ihre Konten legt das
  // Hilfsskript unter apps/api/demo an.
  'apps/web-operator/**',
  'apps/api/demo/demo-operator-*',
  // Die Website mit ihren Auftritten und Bausteinen; ein Bruch dort fiele sonst erst im Wochenlauf auf. Was sie
  // vom Server nur liest (Karte, Datenform, Adressen), prüfen dessen Tests in der Kette, ohne Browser-Lauf.
  'apps/site/**',
  // Wovon der Lauf selbst abhängt: Wegwerf-Datenbank, ihr Docker-Aufruf, Image und Rollen.
  'tools/throwaway-db/**',
  'tools/image-check/**',
  'docker-compose.yml',
  'docker/postgres/init/**',
  '.github/workflows/e2e.yml',
  // Hier steht diese Liste; eine Änderung an ihr löst den Lauf aus wie früher eine am Pfadfilter in e2e.yml.
  'tools/merge-gate/**',
]);

// Wo eine geänderte Markdown-Datei die Prüfkette nicht braucht: Prettier übergeht diese Orte in `pnpm check`
// (.prettierignore), und was die Kette sonst an Markdown prüft (Wortgrenzen, Ist-Architektur), prüft das Tor
// selbst. Markdown anderswo formatiert die Kette mit Prettier, also läuft sie dafür.
export const DOCS_ONLY_PATHS = Object.freeze([
  'docs/**',
  '.claude/**',
  'retell-ai/**',
  '**/README.md',
  '**/CLAUDE.md',
]);

/**
 * Ein Muster als regulärer Ausdruck: `**` als ganzer Abschnitt trifft beliebig viele Ordner, auch keinen;
 * `*` trifft alles außer `/`; alles andere zählt wörtlich. Was Pfadfilter von GitHub sonst kennen (`?`,
 * Klammern, Ausschluss mit `!`, `**` als Teil eines Abschnitts), wird abgelehnt, damit nichts still anders
 * trifft. Dateinamen dürfen Zeilentrenner enthalten; `s` lässt `.` auch diese treffen.
 * @param {string} pattern
 */
export function patternToRegExp(pattern) {
  if (/[?[\]]/.test(pattern) || pattern.startsWith('!')) {
    throw new Error(`Muster nicht unterstützt: ${pattern}`);
  }
  const segments = pattern.split('/');
  if (segments.some((segment) => segment.includes('**') && segment !== '**')) {
    throw new Error(`** nur als ganzer Abschnitt: ${pattern}`);
  }
  const source = segments
    .map((segment, index) => {
      if (segment !== '**') {
        const literal = segment.split('*').map((part) => part.replace(/[.+^${}()|\\]/g, '\\$&'));
        return literal.join('[^/]*') + (index < segments.length - 1 ? '/' : '');
      }
      return index < segments.length - 1 ? '(?:.*/)?' : '.*';
    })
    .join('');
  return new RegExp(`^${source}$`, 's');
}

const E2E_MATCHERS = E2E_PATHS.map(patternToRegExp);
const DOCS_ONLY_MATCHERS = DOCS_ONLY_PATHS.map(patternToRegExp);

const REVIEWERS = Object.keys(
  JSON.parse(
    readFileSync(new URL('../../.claude/hooks/lib/reviewers.json', import.meta.url), 'utf8'),
  ),
);

// Doku, die ein Test der Kette liest: Eine Änderung daran kann ihn rot machen.
const READ_BY_TESTS = new Set([
  'docs/konzept/vertraege/datenwoerterbuch.md',
  // Befehle darin müssen zum Entschlüsseln und zum Wegwerf-Zertifikat der Auslieferung passen.
  'docs/betrieb-ernstfall.md',
  'docs/entwicklung.md',
  // Zu jedem Prüfer aus reviewers.json verlangt ein Test die Beschreibung.
  ...REVIEWERS.map((reviewer) => `.claude/agents/${reviewer}.md`),
]);

/** @param {string} file */
const isDocsOnly = (file) =>
  file.endsWith('.md') &&
  !READ_BY_TESTS.has(file) &&
  DOCS_ONLY_MATCHERS.some((matcher) => matcher.test(file));

/**
 * Welche Prüfung muss laufen? `files` sind die geänderten Dateien des geprüften Merge-Commits, bei
 * Umbenennungen alter und neuer Name; `baseRef` ist der Ziel-Zweig, `defaultBranch` der Hauptzweig.
 * @param {{ eventName: string | undefined, baseRef: string | undefined, defaultBranch: string | undefined, files: string[] | null }} input
 */
export function decideRuns({ eventName, baseRef, defaultBranch, files }) {
  const everything = { check: true, e2e: true };
  // Lauf auf main, von Hand oder nach Zeitplan prüft immer alles.
  if (eventName !== 'pull_request') return everything;
  // Ein Pull Request gegen einen anderen Zweig kann später ohne neuen Lauf auf main umgehängt werden.
  if (!baseRef || !defaultBranch || baseRef !== defaultBranch) return everything;
  if (!Array.isArray(files) || files.length === 0) return everything;
  return {
    // Reine Doku prüft die Kette nicht; andere Dateien unter docs/ (CSV-Vorlagen, CSS des Design-Systems)
    // schon, an ihnen hängen Tests.
    check: !files.every(isDocsOnly),
    e2e: files.some((file) => E2E_MATCHERS.some((matcher) => matcher.test(file))),
  };
}

/**
 * Ist das Tor grün? `changes` und `run` sind Job-Ergebnisse von GitHub, `needed` die Entscheidung des
 * Vorab-Jobs als Text. Grün nur, wenn die Prüfung grün war oder zu Recht übersprungen wurde.
 * @param {{ changes: string | undefined, run: string | undefined, needed: string | undefined }} input
 */
export function gateVerdict({ changes, run, needed }) {
  if (changes !== 'success') {
    return {
      ok: false,
      reason: `Vorab-Schritt nicht erfolgreich (${changes || 'kein Ergebnis'}).`,
    };
  }
  if (run === 'success') return { ok: true, reason: 'Prüfung grün.' };
  if (run === 'skipped' && needed === 'false') {
    return { ok: true, reason: 'Prüfung zu Recht übersprungen: keine betroffene Datei geändert.' };
  }
  if (run === 'skipped') {
    return {
      ok: false,
      reason: `Prüfung übersprungen, obwohl sie laufen müsste (Entscheidung: ${needed || 'keine'}).`,
    };
  }
  return { ok: false, reason: `Prüfung nicht grün (${run || 'kein Ergebnis'}).` };
}
