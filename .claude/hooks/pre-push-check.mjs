// PreToolUse (Bash|PowerShell): lässt vor `git push` die Kurzprüfung laufen (tools/quick-check, `pnpm check:quick`), in
// dem Ordner und in der Fassung, die hochgeladen wird. Eigener Hook statt Teil von pre-bash-guard.mjs: Der soll jeden
// Befehl in Sekunden beurteilen; läuft ihm die Zeit ab, geht der Befehl ungeprüft durch.
//
// Angehalten wird bei einem Fund und wenn die Kurzprüfung selbst abstürzt oder hängt: Dann hat niemand die Inhalte
// geprüft, und was einmal öffentlich ist, lässt sich nicht zurückholen. Durchgelassen, aber gemeldet wird, wenn nur ein
// einzelnes Werkzeug abstürzt oder zu lange braucht: Dasselbe prüft die CI noch einmal, ohne sie kein Merge.
import { logEvent, projectDir, readGuardInput, reject } from './lib.mjs';
import { gitFindings } from './lib/git-safety.mjs';
import { plannedPushes } from './lib/pushes.mjs';
import { HARD_LIMIT_MS, SCRIPT, runQuickCheck } from './lib/quick-check.mjs';
import { parseCommand } from './lib/shell-command.mjs';

const HELD = 'Hochladen angehalten';
// Claude Code gibt höchstens 10.000 Zeichen je Text weiter.
const MAX_CHARS = 9_000;
/** @param {string} text */
const short = (text) =>
  text.length <= MAX_CHARS
    ? text
    : `${text.slice(0, MAX_CHARS)}\n… gekürzt, vollständig: pnpm check:quick`;

const CONTENTS_ONLY =
  'Dieser Zweig hat die Kurzprüfung noch nicht: Geprüft sind nur verbotene Inhalte, nicht Typen und Lint. Bald origin/main einmischen.';
const INCOMPLETE =
  'Die Kurzprüfung vor dem Hochladen ist nicht vollständig gelaufen, hochgeladen wird trotzdem. Den Rest prüft die CI.';
/** @type {Record<string, string>} */
const STOPPED = {
  findings: `${HELD}: Kurzprüfung rot. Beheben, einchecken, erneut hochladen.`,
  crashed: `${HELD}: Die Kurzprüfung selbst ist abgestürzt, die Inhalte sind ungeprüft. Ursache in ${SCRIPT} beheben oder origin/main einmischen.`,
  hung: `${HELD}: Die Kurzprüfung hat sich nicht rechtzeitig beendet, die Inhalte sind ungeprüft. Einmal wiederholen, dann Sirat melden.`,
};

const input = readGuardInput('command');
const command = String(input.tool_input.command);
if (!/\bpush\b/.test(command)) process.exit(0);

async function check() {
  const calls = parseCommand(
    command,
    input.cwd || projectDir(input),
    input.tool_name === 'PowerShell',
  );
  // Was die Befehls-Sperre ohnehin anhält, braucht keine Prüfung.
  if (gitFindings(calls).length > 0) return;
  const { errors, pushes } = plannedPushes(calls, projectDir(input));
  if (errors.length > 0) reject(HELD, errors);

  const deadline = performance.now() + HARD_LIMIT_MS;
  /** @type {string[]} */
  const messages = [];
  /** @type {string[]} */
  const context = [];
  for (const { root, tips } of pushes) {
    // Eine Grenze für alle Ordner zusammen: Liefe Claude Code die Zeit ab, ginge der Befehl ohne Meldung durch.
    const { outcome, contentsOnly, text } = await runQuickCheck({
      root,
      tips,
      limitMs: deadline - performance.now(),
    });
    if (STOPPED[outcome] !== undefined) reject(STOPPED[outcome], [short(text)]);
    if (contentsOnly) messages.push(CONTENTS_ONLY);
    if (outcome === 'incomplete') {
      messages.push(INCOMPLETE);
      context.push(text);
    } else {
      context.push(...text.split(/\r?\n/).filter((line) => line.startsWith('Hinweis: ')));
    }
  }
  if (messages.length + context.length === 0) return;
  for (const title of messages) logEvent(input, { event: 'warning', tool: input.tool_name, title });
  process.stdout.write(
    JSON.stringify({
      ...(messages.length > 0 ? { systemMessage: messages.join('\n') } : {}),
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: short([...messages, ...context].join('\n')),
      },
    }),
  );
}

try {
  await check();
} catch (error) {
  reject(`${HELD}: Der Hook selbst ist gescheitert, die Inhalte sind ungeprüft. Sirat melden.`, [
    String(error?.stack ?? error),
  ]);
}
