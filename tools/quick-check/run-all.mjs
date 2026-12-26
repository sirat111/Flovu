// `node tools/quick-check/run-all.mjs <skript> …` — fährt pnpm-Skripte nacheinander, jedes bis zum Ende. Rot, wenn
// eines rot ist. `a && b` würde nach dem ersten Rot aufhören, und die Funde des zweiten kämen erst eine Runde später.
import { spawnSync } from 'node:child_process';
import { pnpmCommand } from '../throwaway-db/pnpm-command.mjs';
import { nodeCrashHint } from './node-crash-hint.mjs';

const names = process.argv.slice(2);
if (names.length === 0) throw new Error('Mindestens ein Skript nennen.');

// Strg+C: 130 unter Linux, 0xC000013A unter Windows.
/** @type {Set<number | null>} */
const INTERRUPTED = new Set([130, 0xc000013a]);

const red = [];
for (const name of names) {
  const { command, args } = pnpmCommand(process.env, [name]);
  const { status, signal, error } = spawnSync(command, args, { stdio: 'inherit' });
  if (status === 0) continue;
  red.push(`${name} (${error?.message ?? signal ?? `Code ${status}`})`);
  // Ein Abbruch von außen gilt dem ganzen Lauf.
  if (signal !== null || INTERRUPTED.has(status)) break;
}
if (red.length > 0) {
  process.stderr.write(`rot: ${red.join(', ')}\n`);
  const hint = nodeCrashHint(process);
  if (hint !== undefined) process.stderr.write(`${hint}\n`);
  process.exitCode = 1;
}
