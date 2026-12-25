// Welche Prüfer wann und in welcher Sitzung liefen, aus dem Protokoll, das .claude/hooks/log-event.mjs schreibt.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Bei 5 MB beginnt der Hook eine neue Datei und benennt die alte um.
const FILES = ['events.1.jsonl', 'events.jsonl'];

function parse(line) {
  try {
    return JSON.parse(line);
  } catch {
    // Zwei Sitzungen können gleichzeitig schreiben; eine zerrissene Zeile belegt keinen Lauf.
    return {};
  }
}

/** `{ reviewer, session, start, end }` je Lauf; ein fortgesetzter Prüfer zählt jedes Mal neu, `end` ist null, solange er läuft. */
export function readRuns(mainFolder) {
  const files = FILES.map((name) => join(mainFolder, '.claude/state', name)).filter((file) => existsSync(file));
  if (files.length === 0) throw new Error(`Kein Protokoll unter ${join(mainFolder, '.claude/state')}: Welche Prüfer liefen, ist nicht belegbar.`);
  const runs = [];
  const running = new Map();
  for (const line of files.flatMap((file) => readFileSync(file, 'utf8').split('\n'))) {
    const { event, agent, agentId, session, ts } = parse(line);
    if (event === 'agent_start') {
      const run = { reviewer: agent, session, start: ts, end: null };
      runs.push(run);
      running.set(agentId, run);
    } else if (event === 'agent_stop' && running.has(agentId)) {
      running.get(agentId).end = ts;
      running.delete(agentId);
    }
  }
  return runs;
}
