#!/usr/bin/env node
// Wartehilfe des Skills `fluvo-testlauf`: Ein schwerer Lauf (volle Tests, Lint über das Repo, Ende-zu-Ende)
// startet erst, wenn auf diesem Rechner kein anderer läuft — gleich aus welcher Sitzung oder welchem Ordner.
//
//   node .claude/skills/fluvo-testlauf/freie-bahn.mjs && pnpm test:affected
//
// Ende 0: Bahn frei und für eine Minute für diesen Aufrufer vorgemerkt. Ende 2: nach der Wartezeit noch
// belegt. `--nur-pruefen` wartet nicht und merkt nichts vor (0 frei, 2 belegt). `--max-minuten=<n>` ändert
// die Wartezeit; die Vorgabe bleibt unter der Zehn-Minuten-Grenze eines Werkzeug-Aufrufs.
//
// Die Sperre ist weich: Sie wirkt nur, wenn jeder schwere Lauf über sie startet. Erzwungen wird nichts.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const POLL_MS = 5_000;
const DEFAULT_MAX_MINUTES = 8;
// So lange gilt eine Vormerkung. Danach ist der vorgemerkte Lauf selbst als Prozess sichtbar.
const CLAIM_MS = 60_000;
const CLAIM_DIR = join(tmpdir(), 'flovu-schwerer-lauf.vormerkung');

// pnpm-Skripte, die als Ganzes schwer sind. Sie zählen vom Start bis zum Ende, auch während ein leichtes
// Glied der Kette läuft (Typprüfung, Format) und gerade kein Test-Prozess lebt.
const HEAVY_PNPM_SCRIPTS = [
  'check',
  'check:throwaway',
  'test',
  'test:db',
  'test:coverage',
  'test:affected',
  'test:e2e',
  'test:e2e:throwaway',
  'lint',
];
const PNPM_CALL = new RegExp(
  `pnpm(?:-native)?(?:\\.exe|\\.js|\\.cjs|\\.mjs)?"?\\s+(?:run\\s+)?(${HEAVY_PNPM_SCRIPTS.join('|')})(?=\\s|$)`,
);

// Werkzeuge, die schwer sind, auch wenn sie ohne pnpm-Skript gestartet wurden.
const HEAVY_TOOLS = [
  { label: 'Vitest', pattern: /\/vitest\// },
  { label: 'ESLint', pattern: /\/eslint\/bin\/eslint\.js/ },
  { label: 'Playwright', pattern: /\/(?:@playwright\/test|playwright)\/cli\.js/ },
  // Nur Prüfkette und Tests; eine App zum Ansehen (`serve:…`) oder eine Vorführung belegt die Bahn nicht.
  {
    label: 'Prüfkette mit Wegwerf-Datenbank',
    pattern: /tools\/throwaway-db\/cli\.mjs"?\s*(?:$|check(?:\s|$)|test:)/,
  },
];

/** Was für ein schwerer Lauf hinter einer Befehlszeile steckt, sonst `null`. */
export function heavyRunLabel(commandLine) {
  const line = commandLine.replace(/\\/g, '/').trim();
  const pnpmScript = PNPM_CALL.exec(line)?.[1];
  if (pnpmScript !== undefined) return `pnpm ${pnpmScript}`;
  return HEAVY_TOOLS.find((tool) => tool.pattern.test(line))?.label ?? null;
}

// Der Ordner des Checkouts, aus dem ein Werkzeug gestartet wurde — nur sein Name, nie die Befehlszeile.
function checkoutName(commandLine) {
  const match = /([^/"\s]+)\/node_modules\//.exec(commandLine.replace(/\\/g, '/'));
  return match?.[1] ?? null;
}

/** Zeilen `pid|sekunden|befehlszeile` zu schweren Läufen. */
export function heavyRunsFrom(processLines, ownPid = process.pid) {
  const runs = [];
  for (const raw of processLines.split(/\r?\n/)) {
    const match = /^\s*(\d+)\|(\d+)\|(.*)$/.exec(raw);
    if (match === null) continue;
    const pid = Number(match[1]);
    if (pid === ownPid) continue;
    const label = heavyRunLabel(match[3]);
    if (label === null) continue;
    runs.push({ pid, seconds: Number(match[2]), label, checkout: checkoutName(match[3]) });
  }
  return runs;
}

function listProcessLines() {
  if (process.platform === 'win32') {
    const command =
      'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\' OR Name LIKE \'pnpm%\'" | ForEach-Object { ' +
      "'{0}|{1}|{2}' -f $_.ProcessId, [int]((Get-Date) - $_.CreationDate).TotalSeconds, $_.CommandLine }";
    return execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', windowsHide: true, timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
  }
  const text = execFileSync('ps', ['-eo', 'pid=,etimes=,args='], {
    encoding: 'utf8',
    timeout: 20_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return text
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null && /(?:^|\/)(?:node|pnpm)\S*\s/.test(`${match[3]} `))
    .map((match) => `${match[1]}|${match[2]}|${match[3]}`)
    .join('\n');
}

function claimAgeMs(now) {
  try {
    return now - statSync(CLAIM_DIR).mtimeMs;
  } catch {
    // Keine Vormerkung da.
    return null;
  }
}

// Vormerken über ein Verzeichnis: Anlegen gelingt nur einem von mehreren Wartenden. Die Vormerkung läuft
// allein über ihr Alter ab; niemand muss sie freigeben, ein abgebrochener Aufrufer blockiert nichts.
function tryClaim(now = Date.now()) {
  const age = claimAgeMs(now);
  if (age !== null && age < CLAIM_MS) return false;
  try {
    if (age !== null) rmSync(CLAIM_DIR, { recursive: true, force: true });
    mkdirSync(CLAIM_DIR);
    return true;
  } catch (error) {
    // Ein anderer Wartender war schneller. Lässt sich gar nicht vormerken (kein Schreibrecht), blockiert
    // das den Lauf nicht.
    return error?.code !== 'EEXIST';
  }
}

// Ein Lauf besteht aus vielen Prozessen (ein Vitest-Lauf aus einem je Arbeiter). Gezeigt wird je Art und
// Ordner eine Zeile mit dem ältesten Prozess; bei pnpm sagt der Pfad nichts über den Ordner des Laufs.
function describe(runs, claimed) {
  const groups = new Map();
  for (const run of runs) {
    const checkout = run.label.startsWith('pnpm ') ? null : run.checkout;
    const key = `${run.label}|${checkout ?? ''}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { ...run, checkout, count: 1 });
    else {
      group.count += 1;
      if (run.seconds > group.seconds) Object.assign(group, { seconds: run.seconds, pid: run.pid });
    }
  }
  const lines = [...groups.values()].map((group) => {
    const where = group.checkout === null ? '' : `, Ordner ${group.checkout}`;
    const since = group.seconds < 60 ? 'unter 1' : String(Math.round(group.seconds / 60));
    const count = group.count > 1 ? ` (${group.count} Prozesse)` : '';
    return `  - ${group.label}${count}, seit ${since} min${where}, ältester PID ${group.pid}`;
  });
  if (claimed) lines.push('  - gerade von einem anderen Wartenden vorgemerkt (höchstens eine Minute)');
  return `Bahn belegt:\n${lines.join('\n')}`;
}

function maxMinutesFrom(args) {
  const raw = args.find((arg) => arg.startsWith('--max-minuten='))?.split('=')[1];
  const minutes = Number(raw);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_MAX_MINUTES;
}

async function main(args) {
  // In der CI läuft je Auftrag ein eigener Rechner; dort gibt es nichts abzuwarten.
  if (process.env['CI'] === 'true') return 0;
  const checkOnly = args.includes('--nur-pruefen');
  const maxMinutes = maxMinutesFrom(args);
  const deadline = Date.now() + maxMinutes * 60_000;
  let announced = '';
  for (;;) {
    let runs;
    try {
      runs = heavyRunsFrom(listProcessLines());
    } catch {
      console.error('Prozessliste nicht lesbar — die Sperre wirkt in diesem Lauf nicht.');
      return 0;
    }
    const now = Date.now();
    const age = claimAgeMs(now);
    const claimedByOther =
      runs.length === 0 && (checkOnly ? age !== null && age < CLAIM_MS : !tryClaim(now));
    if (runs.length === 0 && !claimedByOther) {
      console.log('Bahn frei.');
      return 0;
    }
    const text = describe(runs, claimedByOther);
    if (text !== announced) {
      console.log(text);
      announced = text;
    }
    if (checkOnly) return 2;
    if (Date.now() + POLL_MS > deadline) {
      console.log(`Nach ${maxMinutes} Minuten noch belegt. Erneut aufrufen oder melden — nicht trotzdem starten.`);
      return 2;
    }
    await delay(POLL_MS);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
