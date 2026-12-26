// `pnpm flaky [--tage=30]` — Wackeltests aus den GitHub-Läufen: welche Tests beim ersten Versuch rot und auf demselben
// Commit danach grün waren. Liest nur, über die angemeldete `gh`-CLI. Protokolle hebt GitHub 90 Tage auf.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { attemptsByCommit, days, flakyTests, ownRuns, summary } from './flaky-tests.mjs';

const run = promisify(execFile);
/** @param {...string} args */
const gh = async (...args) => (await run('gh', args, { maxBuffer: 256 * 1024 * 1024 })).stdout;

const MAX_DAYS = 90;
const USAGE = `Aufruf: pnpm flaky [--tage=1…${MAX_DAYS}]\n`;

/** @param {string[]} args */
function daysFrom(args) {
  if (args.length === 0) return 30;
  const count = Number(/^--tage=(\d+)$/.exec(args[0])?.[1]);
  return args.length === 1 && count >= 1 && count <= MAX_DAYS ? count : undefined;
}

/**
 * @param {string} span
 * @returns {Promise<import('./flaky-tests.mjs').WorkflowRun[]>}
 */
async function runsIn(span) {
  const query = `repos/{owner}/{repo}/actions/runs?per_page=100&created=${span}`;
  /** @type {{ total_count: number, workflow_runs: import('./flaky-tests.mjs').WorkflowRun[] }[]} */
  const pages = JSON.parse(await gh('api', '--paginate', '--slurp', query));
  const runs = pages.flatMap(({ workflow_runs: page }) => page);
  // Lieber abbrechen als eine Liste zeigen, in der still etwas fehlt.
  if (runs.length < pages[0].total_count) {
    throw new Error(
      `GitHub gab für ${span} nur ${runs.length} von ${pages[0].total_count} Läufen heraus.`,
    );
  }
  return runs;
}

/**
 * @param {number} id
 * @param {number} attempt
 */
const conclusionOf = async (id, attempt) =>
  (
    await gh(
      'api',
      `repos/{owner}/{repo}/actions/runs/${id}/attempts/${attempt}`,
      '--jq',
      '.conclusion',
    )
  ).trim();

/** @param {import('./flaky-tests.mjs').Attempt} one */
async function logOf({ id, attempt }) {
  try {
    return await gh('run', 'view', String(id), '--attempt', String(attempt), '--log-failed');
  } catch (error) {
    process.stderr.write(
      `Protokoll zu Lauf ${id}, Versuch ${attempt}: ${String(error.stderr || error.message).trim()}\n`,
    );
    return undefined;
  }
}

const count = daysFrom(process.argv.slice(2));
if (count === undefined) {
  process.stderr.write(USAGE);
  process.exitCode = 2;
} else {
  const spans = days(new Date(), count);
  const runs = [];
  for (const span of spans) runs.push(...(await runsIn(span)));
  const own = ownRuns(runs);
  const result = await flakyTests(await attemptsByCommit(own, conclusionOf), logOf);
  const [from] = spans[0].split('..');
  const to = /** @type {string} */ (spans.at(-1)).split('..')[1];
  process.stdout.write(summary(result, { from, to, runs: own.length }));
  if (own.length === 0 || result.unread.length > 0) process.exitCode = 1;
}
