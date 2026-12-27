import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Eine Pflicht-Prüfung in GitHub sperrt jeden Pull Request, an dem sie nie startet, und ist uneindeutig, wenn
// zwei Jobs gleich heißen. Deshalb starten Prüfkette und Browser-Lauf bei jedem Pull Request, entscheiden in
// einem Vorab-Job, ob sie laufen müssen, und enden in einer Torprüfung mit eigenem Namen. Geprüft wird der
// Text der Abläufe nach Jobs, nicht nach exakten Zeilen.

const WORKFLOWS = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
const read = (file) => readFileSync(join(WORKFLOWS, file), 'utf8');
const ci = read('ci.yml');
const e2e = read('e2e.yml');
const image = read('image.yml');
const RULESET = fileURLToPath(new URL('../../.github/rulesets/main.json', import.meta.url));
const ruleset = existsSync(RULESET) ? JSON.parse(readFileSync(RULESET, 'utf8')) : {};

/** Ein Block aus Zeilen, die unter `header` (exakt, mit Einrückung) stärker eingerückt folgen. */
function block(text, header) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line === header || line.startsWith(`${header} `));
  if (start === -1) return undefined;
  const indent = /^(\s*)/.exec(header)?.[1].length ?? 0;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (
      line.trim() !== '' &&
      !line.trim().startsWith('#') &&
      /^(\s*)/.exec(line)[1].length <= indent
    ) {
      break;
    }
    body.push(line);
  }
  return body.join('\n');
}

/** Die Schlüssel unter `jobs:` (zwei Leerzeichen eingerückt). */
function jobKeys(text) {
  const jobs = block(text, 'jobs:') ?? '';
  return [...jobs.matchAll(/^ {2}([\w-]+):\s*$/gm)].map((m) => m[1]);
}

const job = (text, key) => block(text, `  ${key}:`) ?? '';
const field = (jobText, name) => new RegExp(`^ {4}${name}:\\s*(.+)$`, 'm').exec(jobText)?.[1] ?? '';
const needs = (jobText) =>
  field(jobText, 'needs')
    .replace(/[[\]\s]/g, '')
    .split(',')
    .filter(Boolean);
const triggers = (text) => block(text, 'on:') ?? '';
const onPullRequest = (text) => /^ {2}pull_request:/m.test(triggers(text));

/** Der Name, unter dem GitHub einen Job als Prüfung zeigt: `name:` auf Job-Ebene, sonst der Schlüssel. */
const checkName = (text, key) => field(job(text, key), 'name').replace(/^['"]|['"]$/g, '') || key;

/** Die Schritte eines Jobs als Textblöcke (Listenpunkte sechs Leerzeichen eingerückt). */
function jobSteps(jobText) {
  const blocks = [];
  for (const line of jobText.split(/\r?\n/)) {
    if (line.startsWith('      - ')) blocks.push([line]);
    else if (blocks.length > 0) blocks.at(-1)?.push(line);
  }
  return blocks.map((lines) => lines.join('\n'));
}

const stepId = (stepText) => /^ {8}id:\s*(\S+)\s*$/m.exec(stepText)?.[1];

/** Die Zuweisungen unter `env:` eines Schritts; Kommentarzeilen zählen nicht. */
function stepEnv(stepText) {
  const env = block(stepText, '        env:') ?? '';
  return Object.fromEntries(
    [...env.matchAll(/^ {10}([A-Za-z_][\w]*):[ \t]*(.*?)[ \t]*$/gm)].map((m) => [m[1], m[2]]),
  );
}

/** Kein `continue-on-error` und kein `|| true`, `|| :` oder `|| exit 0` in einem Skript des Jobs. */
function expectSwallowsNothing(jobText) {
  expect(jobText).not.toMatch(/continue-on-error/);
  for (const script of runScripts(jobText)) {
    expect(script).not.toMatch(/\|\|\s*(?:true|:|exit\s+0)\b|\|\|\s*:(?:\s|$)/m);
  }
}

/** Rechte als `name:wert`, aus einem `permissions:`-Block. */
const rights = (permissions) =>
  [...(permissions ?? '').matchAll(/^\s+([\w-]+):\s*(\w+)\s*$/gm)].map((m) => `${m[1]}:${m[2]}`);

/** Die `run:`-Texte eines Jobs, einzeilig oder als Block. */
function runScripts(jobText) {
  const lines = jobText.split(/\r?\n/);
  const scripts = [];
  lines.forEach((line, index) => {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(line);
    if (!m) return;
    if (m[2] !== '|' && m[2] !== '>-' && m[2] !== '>') {
      scripts.push(m[2]);
      return;
    }
    const indent = m[1].length;
    const body = [];
    for (const next of lines.slice(index + 1)) {
      if (next.trim() !== '' && /^(\s*)/.exec(next)[1].length <= indent) break;
      body.push(next);
    }
    scripts.push(body.join('\n'));
  });
  return scripts;
}

const FLOWS = [
  {
    file: 'ci.yml',
    text: ci,
    changes: 'ci-changes',
    run: 'check',
    gate: 'merge-gate',
    output: 'check',
  },
  {
    file: 'e2e.yml',
    text: e2e,
    changes: 'e2e-changes',
    run: 'e2e',
    gate: 'e2e-gate',
    output: 'e2e',
  },
];

// Entwürfe laufen überall mit: Der Merge-Wächter meldet an ihnen „alle Prüfungen grün“, und eine übersprungene Prüfung
// zählt dabei als bestanden. Startete sie erst mit der Freigabe, könnte er mergen, bevor sie angefangen hat.
describe.each(
  readdirSync(WORKFLOWS)
    .map((file) => ({ file, text: read(file) }))
    .filter(({ text }) => onPullRequest(text)),
)('$file at drafts', ({ text }) => {
  it('runs like at every other pull request', () => {
    const conditions = jobKeys(text).map((key) => field(job(text, key), 'if'));
    for (const condition of conditions) expect(condition).not.toContain('draft');
  });

  it('starts on new commits, not when a draft is marked ready', () => {
    const types = /^\s+types:\s*\[([^\]]*)\]/m.exec(block(text, '  pull_request:') ?? '')?.[1];
    expect(types?.split(',').map((type) => type.trim())).toEqual([
      'opened',
      'synchronize',
      'reopened',
    ]);
  });
});

describe.each(FLOWS)('$file', ({ text, changes, run, gate, output }) => {
  it('starts at every pull request, without a path filter', () => {
    const pullRequest = block(text, '  pull_request:');
    expect(pullRequest).toBeDefined();
    expect(pullRequest).not.toMatch(/^\s*paths(?:-ignore)?:/m);
  });

  // Entwürfe laufen mit; der Wechsel auf „fertig“ prüfte denselben Commit nur noch einmal.
  it('starts on new commits of a pull request, not when a draft is marked ready', () => {
    const types = /^\s+types:\s*\[([^\]]*)\]/m.exec(block(text, '  pull_request:') ?? '')?.[1];
    expect(types?.split(',').map((type) => type.trim())).toEqual([
      'opened',
      'synchronize',
      'reopened',
    ]);
  });

  it('has the pre-step, the run and the gate as jobs', () => {
    expect(jobKeys(text)).toEqual(expect.arrayContaining([changes, run, gate]));
  });

  describe('pre-step', () => {
    const pre = job(text, changes);

    const decideStep = jobSteps(pre).find((step) =>
      /node tools\/merge-gate\/cli\.mjs decide\b/.test(step),
    );

    it('decides with the merge-gate tool and hands its decision on as the job output', () => {
      expect(decideStep).toBeDefined();
      const id = stepId(decideStep ?? '');
      expect(id).toEqual(expect.any(String));
      const outputs = block(pre, '    outputs:') ?? '';
      const assigned = new RegExp(`^ {6}${output}:\\s*(.+?)\\s*$`, 'm').exec(outputs)?.[1];
      expect(assigned).toBe(`\${{ steps.${id}.outputs.${output} }}`);
    });

    it('passes event, target branch and main branch in as variables', () => {
      expect(stepEnv(decideStep ?? '')).toEqual(
        expect.objectContaining({
          MERGE_GATE_EVENT: '${{ github.event_name }}',
          MERGE_GATE_BASE_REF: '${{ github.base_ref }}',
          MERGE_GATE_DEFAULT_BRANCH: '${{ github.event.repository.default_branch }}',
        }),
      );
    });

    // Die Liste kommt aus dem ausgecheckten Merge-Commit dieses Laufs, nicht aus dem jeweils neuesten Stand
    // des Pull Requests: Sonst entschiede ein späterer Push über das Ergebnis eines früheren Commits.
    it('checks out the merge commit with its parents and leaves the comparison to the tool', () => {
      expect(pre).toMatch(/^\s+fetch-depth:\s*2\s*$/m);
      // Die Logik dazu steht getestet im Werkzeug; im Ablauf bleibt nichts, was sich verdrehen ließe.
      expect(runScripts(decideStep ?? '')).toEqual(['node tools/merge-gate/cli.mjs decide']);
    });

    it('needs no rights beyond reading the code', () => {
      expect(text).not.toMatch(/gh api|GH_TOKEN|pull-requests:/);
      expect(block(pre, '    permissions:')).toBeUndefined();
    });

    // Mit einem anderen Ziel wäre HEAD nicht der Merge-Commit des Laufs und die Liste die falsche.
    it('checks out the commit of the run, not another ref', () => {
      const checkout = jobSteps(pre).find((step) => /uses:\s*actions\/checkout@/.test(step));
      expect(checkout).toBeDefined();
      expect(checkout).not.toMatch(/^\s+ref:/m);
    });

    it('checks out without keeping the token and installs nothing', () => {
      expect(pre).toMatch(/persist-credentials:\s*false/);
      expect(pre).not.toMatch(/pnpm install|setup-node|action-setup/);
      expect(field(pre, 'timeout-minutes')).toMatch(/^\d+$/);
      expect(Number(field(pre, 'timeout-minutes'))).toBeLessThanOrEqual(10);
    });

    it('puts no expression straight into a shell script', () => {
      for (const script of runScripts(pre)) expect(script).not.toContain('${{');
    });
  });

  describe('run', () => {
    const body = job(text, run);

    it('waits for the pre-step and runs exactly when it says so', () => {
      expect(needs(body)).toContain(changes);
      expect(field(body, 'if')).toBe(`\${{ needs.${changes}.outputs.${output} == 'true' }}`);
    });

    // Das Tor sieht nur das Ergebnis des Jobs; ein verschluckter Fehler wäre dort grün.
    it('swallows no failure', () => {
      expectSwallowsNothing(body);
    });
  });

  // Ein übersprungenes Tor zählte bei GitHub als bestanden und bliebe nach dem Wechsel eines Entwurfs auf
  // „fertig“ der jüngste Stand für denselben Commit, bis das neue Tor fertig ist. Deshalb laufen Entwürfe mit.
  it('treats drafts like every other pull request', () => {
    const conditions = jobKeys(text).map((key) => field(job(text, key), 'if'));
    for (const condition of conditions) expect(condition).not.toContain('draft');
    expect(text).not.toMatch(/^\s*if:.*draft/m);
  });

  describe('gate', () => {
    const body = job(text, gate);

    it('waits for both jobs and reports always, even when they fail', () => {
      expect(needs(body).sort()).toEqual([changes, run].sort());
      expect(field(body, 'if')).toBe('${{ always() }}');
    });

    // GitHub sieht nur das Ergebnis des Tors; ein verschluckter Fehler wäre ein grünes Tor.
    it('swallows no failure', () => {
      expectSwallowsNothing(body);
    });

    it('judges with the merge-gate tool from both results and the decision, passed in as variables', () => {
      const judge = jobSteps(body).find((step) =>
        /node tools\/merge-gate\/cli\.mjs gate\b/.test(step),
      );
      expect(judge).toBeDefined();
      expect(stepEnv(judge ?? '')).toEqual({
        MERGE_GATE_CHANGES: `\${{ needs.${changes}.result }}`,
        MERGE_GATE_RUN: `\${{ needs.${run}.result }}`,
        MERGE_GATE_NEEDED: `\${{ needs.${changes}.outputs.${output} }}`,
      });
      for (const script of runScripts(body)) expect(script).not.toContain('${{');
    });
  });
});

// Reine Doku-PRs überspringen die Prüfkette und damit auch `pnpm check:docs`; die Wortgrenzen der Doku prüft
// deshalb das Tor selbst, an jedem Pull Request.
describe('ci.yml gate', () => {
  const steps = jobSteps(job(ci, 'merge-gate'));
  const at = (pattern) => steps.findIndex((step) => pattern.test(step));

  // Beide Werkzeuge prüfen Markdown: die Wortgrenzen samt Nummern und Paket-Köpfen und die Ist-Architektur
  // gegen das Repo.
  const DOC_TOOLS = ['doc-budget', 'architecture-doc'];

  /** Alles, was ein Werkzeug lädt, auch über die Dateien, die es einbindet: `{ file, source }` je Import. */
  function loadedBy(entry) {
    const seen = new Set();
    const open = [entry];
    const imports = [];
    while (open.length > 0) {
      const file = open.pop();
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      for (const [, source] of text.matchAll(
        /^(?:import|export)\s(?:[^;]*?\sfrom\s+)?'([^']+)'/gm,
      )) {
        imports.push({ file, source });
        if (source.startsWith('.')) open.push(join(dirname(file), source));
      }
    }
    return imports;
  }

  it.each(DOC_TOOLS)('runs %s before judging, without condition', (name) => {
    // Ohne Zusatz am Ende: Beide Werkzeuge prüfen auf Wunsch einen anderen Ordner als das Repo.
    const step = at(new RegExp(`node tools/${name}/cli\\.mjs\\s*$`, 'm'));
    expect(step).toBeGreaterThan(-1);
    expect(step).toBeLessThan(at(/node tools\/merge-gate\/cli\.mjs gate\b/));
    expect(steps[step]).not.toMatch(/^\s+if:/m);
    expect(steps[step]).not.toMatch(/continue-on-error/);
  });

  it.each(DOC_TOOLS)('can run %s without installing anything', (name) => {
    const imports = loadedBy(fileURLToPath(new URL(`../${name}/cli.mjs`, import.meta.url)));
    // Ohne diese Zeile wäre der Test auch dann grün, wenn das Muster keinen Import mehr erkennt.
    expect(imports.some(({ source }) => source.startsWith('.'))).toBe(true);
    for (const { file, source } of imports) expect(source, file).toMatch(/^(?:node:|\.\.?\/)/);
  });
});

describe('ci.yml', () => {
  it('can still be called from the run on main', () => {
    expect(triggers(ci)).toMatch(/^ {2}workflow_call:/m);
  });
});

describe('e2e.yml', () => {
  it('keeps its weekly and manual runs', () => {
    expect(triggers(e2e)).toMatch(/^ {2}schedule:/m);
    expect(triggers(e2e)).toMatch(/^ {2}workflow_dispatch:/m);
  });

  it('leaves the path list to the merge-gate tool', () => {
    expect(e2e).not.toMatch(/apps\/web-staff\/\*\*/);
    expect(e2e).toContain('tools/merge-gate');
  });
});

describe('image.yml', () => {
  it('has no job named check, the run on main verifies under its own name', () => {
    expect(jobKeys(image)).not.toContain('check');
    expect(jobKeys(image)).toContain('verify-main');
    expect(job(image, 'verify-main')).toMatch(/uses:\s*\.\/\.github\/workflows\/ci\.yml/);
    expect(needs(job(image, 'publish'))).toEqual(['verify-main']);
  });

  // Ein aufgerufener Ablauf darf keine Rechte verlangen, die der Aufrufer nicht hat; sonst startet der Lauf
  // auf main gar nicht.
  it('grants the called check the rights its jobs ask for, and no more', () => {
    const given = rights(
      block(job(image, 'verify-main'), '    permissions:') ?? block(image, 'permissions:'),
    );
    const asked = new Set([
      ...rights(block(ci, 'permissions:')),
      ...jobKeys(ci).flatMap((key) => rights(block(job(ci, key), '    permissions:'))),
    ]);
    expect(given.sort()).toEqual([...asked].sort());
  });
});

describe('all workflows', () => {
  const files = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));
  const prJobs = files
    .map((file) => ({ file, text: read(file) }))
    .filter(({ text }) => onPullRequest(text))
    .flatMap(({ file, text }) =>
      jobKeys(text).map((key) => ({ file, key, name: checkName(text, key) })),
    );

  it('find the jobs of pull request workflows', () => {
    expect(prJobs.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        'ci-changes',
        'check',
        'merge-gate',
        'e2e-changes',
        'e2e',
        'e2e-gate',
      ]),
    );
  });

  // GitHub zeigt einen Job unter seinem `name:`, sonst unter dem Schlüssel; beides darf nicht kollidieren.
  it('use every job name at a pull request only once', () => {
    const seen = new Map();
    const duplicates = [];
    for (const { file, key, name } of prJobs) {
      for (const label of new Set([key, name])) {
        if (seen.has(label)) duplicates.push(`${label} in ${seen.get(label)} und ${file}`);
        else seen.set(label, file);
      }
    }
    expect(duplicates).toEqual([]);
  });

  it('show the gate jobs under their key', () => {
    for (const { text, gate } of FLOWS) expect(checkName(text, gate)).toBe(gate);
  });
});

describe('ruleset for main', () => {
  const rules = Object.fromEntries((ruleset.rules ?? []).map((rule) => [rule.type, rule]));

  it('applies to the default branch without exceptions', () => {
    expect(ruleset.name).toBe('main');
    expect(ruleset.target).toBe('branch');
    expect(ruleset.enforcement).toBe('active');
    expect(ruleset.conditions).toEqual({ ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } });
    expect(ruleset.bypass_actors).toEqual([]);
  });

  it('forbids deleting and overwriting main', () => {
    expect(Object.keys(rules).sort()).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_status_checks',
    ]);
  });

  it('lets nothing onto main without a pull request, with no approvals required', () => {
    expect(rules.pull_request?.parameters).toEqual({
      required_approving_review_count: 0,
      dismiss_stale_reviews_on_push: false,
      require_code_owner_review: false,
      require_last_push_approval: false,
      required_review_thread_resolution: false,
    });
  });

  it('requires exactly the gate jobs of the workflows, from GitHub Actions, on the newest main', () => {
    const parameters = rules.required_status_checks?.parameters ?? {};
    expect(parameters.strict_required_status_checks_policy).toBe(true);
    const checks = parameters.required_status_checks ?? [];
    expect(checks.map((check) => check.context).sort()).toEqual(
      FLOWS.map(({ gate }) => gate).sort(),
    );
    for (const check of checks) expect(check.integration_id).toBe(15368);
    for (const { text, gate } of FLOWS) expect(jobKeys(text)).toContain(gate);
  });
});

// Was sonst niemand regelmäßig ausführt. Rot heißt hier: ansehen; gesperrt wird damit nichts.
describe('weekly.yml', () => {
  const weekly = existsSync(join(WORKFLOWS, 'weekly.yml')) ? read('weekly.yml') : '';

  it('runs weekly and by hand', () => {
    expect(triggers(weekly)).toMatch(/^ {4}- cron: '\d+ \d+ \* \* [0-6]'$/m);
    expect(triggers(weekly)).toMatch(/^ {2}workflow_dispatch:/m);
  });

  // Die Prüfkette läuft an jedem Pull Request schon; hier käme sie mit der Messung ein zweites Mal dazu.
  it('runs at a pull request only when the run itself changes', () => {
    expect(block(weekly, '  pull_request:')).toMatch(/^ {4}paths:/m);
  });

  it('reads the code and nothing else', () => {
    expect(rights(block(weekly, 'permissions:'))).toEqual(['contents:read']);
    for (const key of jobKeys(weekly)) {
      expect(block(job(weekly, key), '    permissions:')).toBeUndefined();
    }
    expect(weekly).not.toMatch(/secrets\./);
  });

  it('pins every action to a commit', () => {
    const uses = [...weekly.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it('measures the coverage against its thresholds', () => {
    expect(runScripts(job(weekly, 'coverage'))).toContain('pnpm check:throwaway test:coverage');
  });

  it('runs the selected flows in WebKit', () => {
    const body = job(weekly, 'webkit');
    expect(runScripts(body)).toContain('pnpm test:e2e:throwaway');
    expect(body).toMatch(/^ {10}E2E_BROWSER: webkit$/m);
    expect(runScripts(body).join('\n')).toMatch(/playwright install --with-deps webkit/);
  });

  // Einen Job, der seine Grenze erreicht, meldet GitHub als abgebrochen; ein Hänger soll rot enden.
  it('ends a hanging run as failed before the job limit', () => {
    const limit = (key) => Number(field(job(weekly, key), 'timeout-minutes'));
    const step = jobSteps(job(weekly, 'coverage')).at(-1) ?? '';
    const stepLimit = Number(/^ {8}timeout-minutes: (\d+)$/m.exec(step)?.[1]);
    expect(stepLimit).toBeLessThan(limit('coverage'));
    const config = readFileSync(
      fileURLToPath(new URL('../../playwright.config.ts', import.meta.url)),
      'utf8',
    );
    const playwright = Number(
      /globalTimeout: process\.env\.CI \? (\d+) \* 60_000/.exec(config)?.[1],
    );
    expect(playwright).toBeLessThan(limit('webkit'));
  });

  it('swallows no failure', () => {
    expect(jobKeys(weekly)).toEqual(['coverage', 'webkit']);
    for (const key of jobKeys(weekly)) expectSwallowsNothing(job(weekly, key));
  });
});
