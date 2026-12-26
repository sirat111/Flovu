// Welche Prüfer wann und in welcher Sitzung liefen, aus dem Protokoll, das .claude/hooks/log-event.mjs schreibt.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Bei 5 MB beginnt der Hook eine neue Datei und benennt die alte um.
const FILES = ['events.1.jsonl', 'events.jsonl'];

/**
 * @typedef {{ reviewer: string, session: string, start: string, end: string | null }} Run
 * @param {string} line
 * @returns {{ event?: string, agent?: string, agentId?: string, session?: string, ts?: string }}
 */
function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    // Zwei Sitzungen können gleichzeitig schreiben; eine zerrissene Zeile belegt keinen Lauf.
    return {};
  }
}

/**
 * `{ reviewer, session, start, end }` je Lauf; ein fortgesetzter Prüfer zählt jedes Mal neu, `end` ist null, solange er läuft.
 * @param {string} mainFolder
 * @returns {Run[]}
 */
export function readRuns(mainFolder) {
  const files = FILES.map((name) => join(mainFolder, '.claude/state', name)).filter((file) =>
    existsSync(file),
  );
  if (files.length === 0)
    throw new Error(
      `Kein Protokoll unter ${join(mainFolder, '.claude/state')}: Welche Prüfer liefen, ist nicht belegbar.`,
    );
  /** @type {Run[]} */
  const runs = [];
  /** @type {Map<string | undefined, Run>} */
  const running = new Map();
  for (const line of files.flatMap((file) => readFileSync(file, 'utf8').split('\n'))) {
    const { event, agent, agentId, session, ts } = parse(line);
    if (event === 'agent_start') {
      const run = /** @type {Run} */ ({ reviewer: agent, session, start: ts, end: null });
      runs.push(run);
      running.set(agentId, run);
    } else if (event === 'agent_stop' && running.has(agentId)) {
      /** @type {Run} */ (running.get(agentId)).end = /** @type {string} */ (ts);
      running.delete(agentId);
    }
  }
  return runs;
}
