import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCAL_REVIEWERS } from '../../.claude/hooks/lib/reviews.mjs';
import {
  DOCS_ONLY_PATHS,
  E2E_PATHS,
  decideRuns,
  gateVerdict,
  patternToRegExp,
} from './merge-gate.mjs';

// Die Kette darf eine Markdown-Datei nur überspringen, wenn Prettier sie in `pnpm check` auch übergeht. Je Ort
// der Eintrag, den .prettierignore dafür tragen muss.
const PRETTIER_IGNORED = {
  'docs/**': 'docs/',
  '.claude/**': '.claude/*',
  'retell-ai/**': 'retell-ai/',
  '**/README.md': 'README.md',
  '**/CLAUDE.md': 'CLAUDE.md',
};

describe('places that hold only docs', () => {
  const ignored = readFileSync(
    fileURLToPath(new URL('../../.prettierignore', import.meta.url)),
    'utf8',
  )
    .split(/\r?\n/)
    .map((line) => line.trim());

  it('are exactly the expected ones', () => {
    expect([...DOCS_ONLY_PATHS]).toEqual(Object.keys(PRETTIER_IGNORED));
  });

  it.each(Object.entries(PRETTIER_IGNORED))('%s is left alone by Prettier', (_pattern, entry) => {
    expect(ignored).toContain(entry);
  });
});

// Je Muster der Pfadliste des Browser-Laufs: Dateien, die ihn auslösen, und knapp daneben liegende, die es
// nicht tun. Die Schlüssel sind zugleich die erwartete Liste: Sie war vorher der Pfadfilter in e2e.yml und
// darf sich beim Umzug ins Werkzeug nicht ändern.
const E2E_CASES = {
  'pnpm-lock.yaml': {
    hit: ['pnpm-lock.yaml'],
    miss: ['apps/api/pnpm-lock.yaml', 'pnpm-lock.yml'],
  },
  '**/package.json': {
    hit: ['package.json', 'apps/api/package.json', 'packages/modules/x/package.json'],
    miss: ['apps/api/package.json.bak', 'package-lock.json', 'apps/api/my-package.json'],
  },
  'playwright.config.ts': {
    hit: ['playwright.config.ts'],
    miss: ['apps/api/playwright.config.ts', 'playwright.config.mts'],
  },
  'e2e/**': {
    hit: ['e2e/orders.spec.ts', 'e2e/helpers/login.ts'],
    miss: ['e2e-notes.txt', 'apps/e2e/x.ts'],
  },
  'tools/e2e/**': {
    hit: ['tools/e2e/ports.ts', 'tools/e2e/sub/x.mjs'],
    miss: ['tools/e2e-other/x.mjs', 'tools/e2e'],
  },
  'apps/web-staff/**': {
    hit: ['apps/web-staff/src/App.tsx'],
    miss: ['apps/web-staffing/src/App.tsx', 'apps/web-staff'],
  },
  'apps/web-operator/**': {
    hit: ['apps/web-operator/src/main.tsx'],
    miss: ['apps/web-operator-old/src/main.tsx'],
  },
  'apps/api/demo/demo-operator-*': {
    hit: ['apps/api/demo/demo-operator-x.mjs', 'apps/api/demo/demo-operator-account.ts'],
    miss: ['apps/api/demo/sub/demo-operator-x.mjs', 'apps/api/demo/demo-operato.ts'],
  },
  // Die Website hat eigene Browser-Tests; ein Bruch an Seiten, Auftritten oder Bausteinen fiele sonst erst im
  // Wochenlauf auf.
  'apps/site/**': {
    hit: [
      'apps/site/src/pages/index.astro',
      'apps/site/auftritte/beispiel-lumen/auftritt.ts',
      'apps/site/astro.config.ts',
    ],
    miss: ['apps/site', 'apps/sites/x.ts', 'apps/site-old/src/pages/index.astro'],
  },
  'tools/throwaway-db/**': {
    hit: ['tools/throwaway-db/cli.mjs'],
    miss: ['tools/throwaway-dbx/cli.mjs'],
  },
  'tools/image-check/**': {
    hit: ['tools/image-check/image-check.mjs'],
    miss: ['tools/image-checker/x.mjs'],
  },
  'docker-compose.yml': {
    hit: ['docker-compose.yml'],
    miss: ['deploy/docker-compose.yml', 'docker-compose.yaml'],
  },
  'docker/postgres/init/**': {
    hit: ['docker/postgres/init/20-fluvo-roles.sh'],
    miss: ['docker/postgres/initdb/x.sh', 'docker/postgres/x.sh'],
  },
  '.github/workflows/e2e.yml': {
    hit: ['.github/workflows/e2e.yml'],
    miss: ['.github/workflows/e2e.yaml', '.github/workflows/ci.yml'],
  },
  // Hier steht die Liste jetzt; eine Änderung an ihr löst den Lauf aus wie früher eine an e2e.yml.
  'tools/merge-gate/**': {
    hit: ['tools/merge-gate/merge-gate.mjs'],
    miss: ['tools/merge-gates/x.mjs'],
  },
};

const TO_MAIN = { eventName: 'pull_request', baseRef: 'main', defaultBranch: 'main' };
const pr = (files) => decideRuns({ ...TO_MAIN, files });

describe('decideRuns', () => {
  describe('outside a pull request', () => {
    it.each(['push', 'workflow_dispatch', 'schedule', 'workflow_call'])(
      'runs both on %s, whatever the files',
      (eventName) => {
        expect(decideRuns({ ...TO_MAIN, eventName, files: ['README.md'] })).toEqual({
          check: true,
          e2e: true,
        });
      },
    );
  });

  // Ein Pull Request gegen einen anderen Zweig kann später auf main umgehängt werden, ohne dass ein neuer
  // Lauf startet; sein Ergebnis bliebe am Commit stehen.
  describe('target branch', () => {
    it.each([
      ['another branch', { baseRef: 'release', defaultBranch: 'main' }],
      ['a branch that only starts like main', { baseRef: 'main-old', defaultBranch: 'main' }],
      ['no target branch', { baseRef: '', defaultBranch: 'main' }],
      ['a missing target branch', { baseRef: undefined, defaultBranch: 'main' }],
      ['no main branch', { baseRef: 'main', defaultBranch: '' }],
      ['a missing main branch', { baseRef: 'main', defaultBranch: undefined }],
    ])('runs both for a docs-only pull request against %s', (_label, target) => {
      expect(
        decideRuns({ eventName: 'pull_request', ...target, files: ['docs/roadmap.md'] }),
      ).toEqual({ check: true, e2e: true });
    });

    it('decides by the files for a pull request against the main branch', () => {
      expect(
        decideRuns({
          eventName: 'pull_request',
          baseRef: 'trunk',
          defaultBranch: 'trunk',
          files: ['docs/roadmap.md'],
        }),
      ).toEqual({ check: false, e2e: false });
    });
  });

  describe('without a usable file list', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['an empty list', []],
      ['no array', 'README.md'],
    ])('runs both with %s', (_label, files) => {
      expect(pr(files)).toEqual({ check: true, e2e: true });
    });
  });

  describe('check chain', () => {
    it('skips a pull request that only changes Markdown in the docs places', () => {
      expect(
        pr([
          'README.md',
          'docs/roadmap.md',
          '.claude/rules/git.md',
          'retell-ai/flow/bestellung/texte.md',
          'CLAUDE.md',
          'packages/db/README.md',
          'apps/api/CLAUDE.md',
        ]).check,
      ).toBe(false);
    });

    // `pnpm check` formatiert Markdown außerhalb dieser Orte mit Prettier; solche Dateien prüft die Kette.
    it.each([
      'packages/x/NOTES.md',
      'tools/osm-streets/ANLEITUNG.md',
      'CHANGELOG.md',
      'apps/api/README.md.md/x.md',
      'docsx/a.md',
      'apps/docs/a.md',
      'packages/db/readme.md',
      'xREADME.md',
    ])('runs for Markdown outside the docs places: %s', (file) => {
      expect(pr(['docs/roadmap.md', file]).check).toBe(true);
    });

    it('runs when one non-Markdown file is among Markdown files', () => {
      expect(pr(['docs/roadmap.md', 'packages/core/src/order.ts']).check).toBe(true);
    });

    it('runs for other files under docs/, tests depend on them', () => {
      expect(pr(['docs/x.csv']).check).toBe(true);
      expect(pr(['docs/konzept/oberflaechen/design-system/tokens.css']).check).toBe(true);
    });

    it.each([
      'docs/konzept/vertraege/datenwoerterbuch.md',
      'docs/betrieb-ernstfall.md',
      'docs/entwicklung.md',
    ])('runs for %s, a test reads it', (guide) => {
      expect(existsSync(fileURLToPath(new URL(`../../${guide}`, import.meta.url)))).toBe(true);
      expect(pr([guide]).check).toBe(true);
      expect(pr(['docs/roadmap.md', guide]).check).toBe(true);
    });

    it('runs for the description of a reviewer, a test requires each of them', () => {
      for (const reviewer of Object.keys(LOCAL_REVIEWERS)) {
        expect(pr([`.claude/agents/${reviewer}.md`]).check, reviewer).toBe(true);
      }
      expect(pr(['.claude/agents/planner.md']).check).toBe(false);
    });

    it('runs for files that only contain .md in their name', () => {
      expect(pr(['docs/notes.md.bak']).check).toBe(true);
      expect(pr(['docs/md']).check).toBe(true);
    });

    it('runs for a name that ends in a space after .md', () => {
      expect(pr(['docs/x.md ']).check).toBe(true);
    });

    // Bei einer Umbenennung verschwindet der alte Name aus dem Stand: auch er zählt.
    it('runs when a TypeScript file is renamed to Markdown', () => {
      expect(pr(['docs/old.md', 'packages/core/src/old.ts']).check).toBe(true);
    });
  });

  describe('browser run', () => {
    it('keeps the path list of the browser run unchanged', () => {
      expect([...E2E_PATHS]).toEqual(Object.keys(E2E_CASES));
    });

    it.each(Object.entries(E2E_CASES))('pattern %s matches its files', (_pattern, { hit }) => {
      for (const file of hit) expect(pr([file]).e2e, file).toBe(true);
    });

    it.each(Object.entries(E2E_CASES))(
      'pattern %s leaves near misses alone',
      (_pattern, { miss }) => {
        for (const file of miss) expect(pr([file]).e2e, file).toBe(false);
      },
    );

    it('runs when one matching file is among others', () => {
      expect(pr(['docs/roadmap.md', 'packages/core/src/x.ts', 'e2e/orders.spec.ts']).e2e).toBe(
        true,
      );
    });

    it('skips a pull request outside the path list', () => {
      expect(pr(['packages/core/src/x.ts', 'docs/roadmap.md']).e2e).toBe(false);
    });

    it('runs for a change to the website', () => {
      expect(pr(['docs/roadmap.md', 'apps/site/src/bausteine/Speisekarte.astro']).e2e).toBe(true);
    });

    // Was die Website nur liest — die Karte der API, ihre Datenform, die Adressen-Tabelle —, hat eigene Tests
    // in der Kette; dafür braucht es den halbstündigen Browser-Lauf nicht.
    it('still skips the server side the website reads from', () => {
      expect(
        pr([
          'apps/api/src/routes/public-menu.ts',
          'packages/schemas/src/site.ts',
          'packages/db/src/site-host-resolver.ts',
          'apps/api/test/public-menu-routes.db.test.ts',
        ]).e2e,
      ).toBe(false);
    });

    it('counts the old name of a renamed file', () => {
      expect(pr(['packages/x/moved.spec.ts', 'e2e/moved.spec.ts']).e2e).toBe(true);
    });

    it('matches names that contain a line break', () => {
      expect(pr(['e2e/a\nb.spec.ts']).e2e).toBe(true);
      expect(pr(['apps/web-staff/a b.tsx']).e2e).toBe(true);
    });
  });
});

// Was das Muster nicht nachbildet, soll beim Laden auffallen, statt still anders zu treffen als GitHub.
describe('patternToRegExp', () => {
  it.each([
    ['a question mark', 'e2e/?.ts'],
    ['an opening bracket', 'e2e/[ab].ts'],
    ['a closing bracket', 'e2e/a].ts'],
    ['a leading exclamation mark', '!e2e/**'],
    ['** at the end of a segment', 'e2e/a**'],
    ['** at the start of a segment', 'e2e/**.ts'],
    ['** in the middle of a segment', 'e2e/a**b/x'],
  ])('rejects %s', (_label, pattern) => {
    expect(() => patternToRegExp(pattern)).toThrow();
  });

  it.each(E2E_PATHS)('accepts %s from the path list', (pattern) => {
    expect(patternToRegExp(pattern)).toBeInstanceOf(RegExp);
  });
});

describe('gateVerdict', () => {
  const RESULTS = ['success', 'failure', 'cancelled', 'skipped'];

  it.each([
    ['success', 'success', 'true'],
    ['success', 'success', 'false'],
    ['success', 'skipped', 'false'],
  ])('passes with changes %s, run %s, needed %s', (changes, run, needed) => {
    const verdict = gateVerdict({ changes, run, needed });
    expect(verdict.ok).toBe(true);
    expect(verdict.reason).toEqual(expect.any(String));
    expect(verdict.reason.length).toBeGreaterThan(0);
  });

  it('passes in exactly those three combinations of known values', () => {
    const passing = [];
    for (const changes of RESULTS) {
      for (const run of RESULTS) {
        for (const needed of ['true', 'false']) {
          if (gateVerdict({ changes, run, needed }).ok) passing.push(`${changes}/${run}/${needed}`);
        }
      }
    }
    expect(passing.sort()).toEqual(
      ['success/success/true', 'success/success/false', 'success/skipped/false'].sort(),
    );
  });

  it.each([
    ['the run failed', { changes: 'success', run: 'failure', needed: 'true' }],
    ['the run was cancelled', { changes: 'success', run: 'cancelled', needed: 'true' }],
    ['the run was skipped although needed', { changes: 'success', run: 'skipped', needed: 'true' }],
    ['the pre-step failed', { changes: 'failure', run: 'skipped', needed: '' }],
    ['the pre-step was cancelled', { changes: 'cancelled', run: 'skipped', needed: 'false' }],
    ['the pre-step was skipped', { changes: 'skipped', run: 'skipped', needed: 'false' }],
    ['the run result is empty', { changes: 'success', run: '', needed: 'false' }],
    ['the pre-step result is empty', { changes: '', run: 'success', needed: 'true' }],
    ['needed is empty', { changes: 'success', run: 'skipped', needed: '' }],
    ['needed is missing', { changes: 'success', run: 'skipped' }],
    ['needed is unknown', { changes: 'success', run: 'skipped', needed: 'False' }],
    ['the run result is unknown', { changes: 'success', run: 'neutral', needed: 'false' }],
    ['nothing is given', {}],
  ])('fails when %s', (_label, input) => {
    const verdict = gateVerdict(input);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason.length).toBeGreaterThan(0);
  });
});
