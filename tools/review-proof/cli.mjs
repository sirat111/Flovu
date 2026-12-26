// `node tools/review-proof/cli.mjs` — Prüfer nennen und ihren Nachweis an den Pull Request schreiben (review-proof.mjs).
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { gh } from '../../.claude/hooks/lib/gh.mjs';
import { createGitHub } from '../../.claude/hooks/lib/pr-merge.mjs';
import { reviewProof } from './review-proof.mjs';
import { readRuns } from './runs.mjs';

/** @param {...string} args */
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();

try {
  const folder = git('rev-parse', '--show-toplevel');
  // Alle Arbeitsordner teilen sich das Protokoll im Hauptordner: Von dort laufen die Hooks.
  const mainFolder = dirname(resolve(git('rev-parse', '--git-common-dir')));
  process.exitCode = await reviewProof(process.argv.slice(2), {
    folder,
    // Das Protokoll kürzt die Kennung ebenso (.claude/hooks/lib.mjs).
    session: (process.env.CLAUDE_CODE_SESSION_ID ?? '').slice(0, 8),
    github: createGitHub(gh),
    runs: () => readRuns(mainFolder),
    say: (text) => process.stdout.write(`${text}\n`),
  });
} catch (error) {
  process.stderr.write(`Abgebrochen: ${error.message}\n`);
  process.exitCode = 1;
}
