// Reine Bausteine von `pnpm flaky`: rote Erstversuche aus den GitHub-Läufen lesen. Ein Test, der auf demselben
// Commit erst rot und dann grün war, ist ein Wackeltest. GitHub zeigt vom wiederholten Lauf nur den letzten Versuch;
// der rote davor fällt ohne dieses Werkzeug aus dem Blick.

const DAY_MS = 86_400_000;
// GitHub gibt je Anfrage höchstens 1000 Läufe heraus und sagt nicht, dass etwas fehlt.
const DAYS_PER_QUESTION = 5;

/**
 * @typedef {{
 *   id: number, name: string, event: string, head_sha: string, created_at: string, run_attempt: number,
 *   conclusion: string | null, html_url: string, path: string, repository: { id: number },
 *   head_repository: { id: number } | null
 * }} WorkflowRun
 * @typedef {{ id: number, attempt: number, conclusion: string | null, name: string, at: string, sha: string, url: string }} Attempt
 * @param {number} ms
 */
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Der Zeitraum der letzten `count` Tage bis heute, in Stücken `von..bis` für die Suche von GitHub.
 * @param {Date} now
 * @param {number} count
 */
export function days(now, count) {
  const last = now.getTime();
  const spans = [];
  for (let from = last - count * DAY_MS; from <= last; from += DAYS_PER_QUESTION * DAY_MS) {
    const to = Math.min(from + (DAYS_PER_QUESTION - 1) * DAY_MS, last);
    spans.push(`${day(from)}..${day(to)}`);
  }
  return spans;
}

/**
 * Die Prüfungen dieses Repos. Ein Lauf aus einer fremden Kopie bringt Testnamen und Fehlertexte mit, die ein Fremder
 * schreibt; Vorschläge von Dependabot sind eigene Abläufe von GitHub.
 * @param {WorkflowRun[]} runs
 */
export const ownRuns = (runs) =>
  runs.filter(
    ({ path, repository, head_repository: source }) =>
      path.startsWith('.github/') && source?.id === repository.id,
  );

// `gh` schreibt Steuerzeichen als `^[[31m` aus, ältere Fassungen geben sie roh weiter.
const COLOURS = /(?:\^\[|\u001b)\[[0-9;]*m/g;
// Job, Schritt und Zeitstempel, die `gh run view --log-failed` vor jede Zeile stellt.
const PREFIX = /^[^\t]*\t[^\t]*\t\uFEFF?\S+Z ?/;

// Was ein Terminal steuert oder die Schreibrichtung dreht, gehört nicht in die Liste.
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
const LINE_LIMIT = 2_000;

/** @param {string} log */
const plainLines = (log) =>
  log
    .split(/\r?\n/)
    .map((text) =>
      text.slice(0, LINE_LIMIT).replace(PREFIX, '').replace(COLOURS, '').replace(INVISIBLE, ''),
    );

/**
 * Die Namen der roten Tests in einem Protokoll, jeder einmal.
 * @param {string} log
 * @returns {string[]}
 */
export function failedTests(log) {
  const names = new Set();
  for (const text of plainLines(log)) {
    // Vitest: ` FAIL   unit  pfad/datei.test.ts > Gruppe > Fall`, für eine ganze Datei ` FAIL   unit  pfad [ pfad ]`
    const vitest =
      /^\s*FAIL\s+(?:\|?[\w-]+\|?\s+)?(\S.*?\.test\.\w+(?: > .*)?)(?: \[ \S.* \])?\s*$/.exec(text);
    if (vitest) names.add(vitest[1].trim());
    // Playwright: `  1) [chromium] › e2e/datei.spec.ts:9:3 › Gruppe › Fall ────`
    const playwright = /^\s*\d+\) \[[^\]]+\] › (\S+\.spec\.ts):\d+:\d+ › (.+?)[\s─]*$/.exec(text);
    if (playwright) names.add([playwright[1], ...playwright[2].split(' › ')].join(' > '));
    const crashed = /Worker exited unexpectedly .*while running test files? (.+)$/.exec(text);
    if (crashed) {
      const file = crashed[1].replace(/^.*?\/(?=(?:apps|packages|tools|\.claude|docs)\/)/, '');
      names.add(`${file} (Testprozess abgestürzt)`);
    }
  }
  return [...names];
}

/**
 * Die erste Fehlerzeile, die etwas sagt.
 * @param {string} log
 */
export function firstError(log) {
  return plainLines(log)
    .map((text) => /^##\[error\](.+)$/.exec(text)?.[1].trim())
    .find((text) => text !== undefined && !text.startsWith('Process completed with exit code'));
}

/**
 * Alle Versuche je Ablauf, Anlass und Commit, der älteste zuerst. `conclusionOf(id, versuch)` liefert das Ergebnis eines früheren
 * Versuchs; der letzte steht im Lauf selbst.
 * @param {WorkflowRun[]} runs
 * @param {(id: number, attempt: number) => Promise<string> | string} conclusionOf
 * @returns {Promise<Attempt[][]>}
 */
export async function attemptsByCommit(runs, conclusionOf) {
  /** @type {Map<string, Attempt[]>} */
  const groups = new Map();
  for (const run of [...runs].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const key = `${run.name}\n${run.event}\n${run.head_sha}`;
    if (!groups.has(key)) groups.set(key, []);
    for (let attempt = 1; attempt <= run.run_attempt; attempt += 1) {
      /** @type {Attempt[]} */ (groups.get(key)).push({
        id: run.id,
        attempt,
        conclusion:
          attempt === run.run_attempt ? run.conclusion : await conclusionOf(run.id, attempt),
        name: run.name,
        at: run.created_at,
        sha: run.head_sha,
        url: run.html_url,
      });
    }
  }
  return [...groups.values()];
}

// So endet ein Lauf, den die Zeitgrenze des Ablaufs beendet, ein neuer Commit oder ein Mensch.
/** @type {Set<string | null>} */
const STOPPED = new Set(['cancelled', 'timed_out']);

/**
 * Wackeltests aus den Versuchen je Commit. `logOf(versuch)` liefert das Protokoll; `undefined` oder leer heißt: nicht
 * lesbar.
 *   tests      Test, dazu jeder rote Versuch, nach dem derselbe Commit grün war
 *   other      ebenso, aber ohne roten Test im Protokoll (meist Netz oder Registry) oder abgebrochen
 *   undecided  wiederholt und nie grün, je Versuch mit den roten Tests; ob es ein Wackler war, ist offen
 *   unread     rot, aber ohne lesbares Protokoll; die Liste ist dann unvollständig
 *   repeated   Zahl der roten oder abgebrochenen Versuche mit Grün danach
 * @param {Attempt[][]} groups
 * @param {(attempt: Attempt) => Promise<string | undefined> | string | undefined} logOf
 */
export async function flakyTests(groups, logOf) {
  /** @type {Map<string, Attempt[]>} */
  const tests = new Map();
  /** @type {(Attempt & { reason: string })[]} */
  const other = [];
  /** @type {(Attempt & { failed: string[] })[]} */
  const undecided = [];
  /** @type {Attempt[]} */
  const unread = [];
  let repeated = 0;
  for (const group of groups) {
    const lastGreen = group.findLastIndex(({ conclusion }) => conclusion === 'success');
    const neverGreen = lastGreen === -1 && group.length > 1;
    for (const [index, one] of group.entries()) {
      const turnedGreen = index < lastGreen;
      if (turnedGreen && STOPPED.has(one.conclusion)) {
        repeated += 1;
        other.push({ ...one, reason: 'abgebrochen: Zeitgrenze, neuer Commit oder von Hand' });
      }
      if (one.conclusion !== 'failure' || !(turnedGreen || neverGreen)) continue;
      if (turnedGreen) repeated += 1;
      const log = (await logOf(one)) ?? '';
      const failed = failedTests(log);
      if (log.trim() === '') unread.push(one);
      else if (neverGreen) undecided.push({ ...one, failed });
      else if (failed.length === 0)
        other.push({ ...one, reason: firstError(log) ?? 'kein Fehlertext' });
      else for (const name of failed) tests.set(name, [...(tests.get(name) ?? []), one]);
    }
  }
  /**
   * @param {Attempt} a
   * @param {Attempt} b
   */
  const newestFirst = (a, b) => b.at.localeCompare(a.at);
  return {
    tests: [...tests]
      .map(([name, seen]) => ({ name, seen: seen.sort(newestFirst) }))
      .sort((a, b) => b.seen.length - a.seen.length || a.name.localeCompare(b.name)),
    other: other.sort(newestFirst),
    undecided: undecided.sort(newestFirst),
    unread: unread.sort(newestFirst),
    repeated,
  };
}

/** @param {Attempt} one */
const place = ({ at, name, attempt, url }) =>
  `${at.slice(0, 10)} · ${name}, Versuch ${attempt} · ${url}`;

/**
 * Die Liste als Text.
 * @param {Awaited<ReturnType<typeof flakyTests>>} result
 * @param {{ from: string | undefined, to: string | undefined, runs: number }} span
 */
export function summary({ tests, other, undecided, unread, repeated }, { from, to, runs }) {
  const lines = [
    `${runs} Läufe vom ${from} bis ${to}, davon ${repeated} rot oder abgebrochen und danach auf demselben Commit grün.`,
    '',
  ];
  if (runs === 0) lines.push('Nichts geprüft: In diesem Zeitraum gibt es keine Läufe.');
  else if (tests.length > 0) lines.push('Erst rot, dann grün:');
  else if (unread.length === 0)
    lines.push('Kein Test war auf demselben Commit erst rot und dann grün.');
  for (const { name, seen } of tests) {
    lines.push(`  ${seen.length}× ${name}`, ...seen.map((one) => `     ${place(one)}`));
  }
  if (other.length > 0) {
    lines.push('', 'Ohne roten Test (Netz, Registry, abgebrochen):');
    for (const one of other) lines.push(`  ${place(one)}`, `     ${one.reason}`);
  }
  if (undecided.length > 0) {
    lines.push(
      '',
      'Wiederholt, aber auf diesem Commit nie grün; ob Wackler oder Fehler, ist offen:',
    );
    for (const one of undecided)
      lines.push(`  ${place(one)}`, ...one.failed.map((name) => `     ${name}`));
  }
  if (unread.length > 0) {
    lines.push('', `Die Liste ist unvollständig, ${unread.length} Protokolle waren nicht lesbar:`);
    for (const one of unread) lines.push(`  ${place(one)}`);
  }
  return `${lines.join('\n')}\n`;
}
