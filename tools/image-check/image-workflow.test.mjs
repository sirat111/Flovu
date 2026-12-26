import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TARGETS } from './image-check.mjs';

// Die CI baut jedes Ziel des Dockerfiles einmal, prüft genau das gebaute Image mit
// tools/image-check/cli.mjs und lädt beim Lauf auf main dieselben Images nach Digest in die Registry
// (ADR 0059 Frage 3). Die Server-Aufstellung erwartet alle drei: FLOVU_APP_IMAGE, FLOVU_OPS_IMAGE,
// FLOVU_BACKUP_IMAGE. Geprüft wird der Text der Workflows nach Schritten, nicht nach exakten Zeilen.

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const imageBuild = read('../../.github/workflows/image-build.yml');
const image = read('../../.github/workflows/image.yml');

const EXPECTED_TARGETS = ['app', 'backup', 'ops'];

/** Die Schritte des Workflows als Textblöcke, getrennt an den Listenpunkten unter `steps:`. */
function steps(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*steps:\s*$/.test(line));
  if (start === -1) throw new Error('Workflow ohne steps.');
  const first = lines.slice(start + 1).find((line) => /^\s*- /.test(line));
  if (first === undefined) throw new Error('Workflow ohne Schritt.');
  const indent = /^(\s*)/.exec(first)?.[1] ?? '';
  const blocks = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith(`${indent}- `)) blocks.push([line]);
    else if (blocks.length > 0) blocks.at(-1)?.push(line);
  }
  return blocks.map((block) => block.join('\n'));
}

const all = steps(imageBuild);
const buildSteps = all.filter((step) => /\bdocker build\b/.test(step));
const buildId = /^\s*id:\s*(\S+)\s*$/m.exec(buildSteps[0] ?? '')?.[1];

/** Die Ziele, die ein Schritt nennt: als Schleife `for target in …` oder einzeln. */
function namedTargets(step, perTarget) {
  const loop = /for\s+target\s+in\s+([^;\n]+?)\s*;\s*do/.exec(step);
  const looped = loop !== null && perTarget.test(step) ? loop[1].trim().split(/\s+/) : [];
  return [...looped, ...EXPECTED_TARGETS.filter((t) => step.includes(`fluvo-${t}`))];
}

describe('image-build.yml', () => {
  it('builds every target of the image check once, each with an image id file', () => {
    expect(buildSteps.length).toBeGreaterThan(0);
    const built = new Set(
      buildSteps.flatMap((step) => [
        ...namedTargets(step, /--target\s+"?\$\{?target\}?"?/),
        ...[...step.matchAll(/--target\s+"?([a-z]+)"?/g)].map((m) => m[1]),
      ]),
    );
    expect([...built].sort()).toEqual(EXPECTED_TARGETS);
    expect([...TARGETS].sort()).toEqual(EXPECTED_TARGETS);
    for (const step of buildSteps) {
      expect(step).toContain('--iidfile');
      expect(step).toMatch(/_id=\$\(cat [^)]*\.iid/);
    }
    expect(buildId).toEqual(expect.any(String));
  });

  it.each(EXPECTED_TARGETS)('checks the built image of target %s in its own step', (target) => {
    const checks = all.filter((step) =>
      new RegExp(`tools/image-check/cli\\.mjs\\s+\\S+\\s+${target}(?=\\s|$)`, 'm').test(step),
    );
    expect(checks).toHaveLength(1);
    // Die Image-Kennung aus dem Bau, nicht ein Name, der zwischendurch umgehängt werden könnte.
    expect(checks[0]).toContain(`steps.${buildId}.outputs.${target}_id`);
    expect(checks[0]).not.toContain(`fluvo-${target}:ci`);
  });

  it('checks the images after building them and before publishing', () => {
    const at = (pattern) => all.findIndex((step) => pattern.test(step));
    const build = at(/\bdocker build\b/);
    const push = at(/\bdocker push\b/);
    for (const target of EXPECTED_TARGETS) {
      const check = at(
        new RegExp(`tools/image-check/cli\\.mjs\\s+\\S+\\s+${target}(?=\\s|$)`, 'm'),
      );
      expect(check, target).toBeGreaterThan(build);
      expect(check, target).toBeLessThan(push);
    }
  });

  describe('publishing', () => {
    const pushSteps = all.filter((step) => /\bdocker push\b/.test(step));
    const push = pushSteps[0] ?? '';

    it('runs only with publish on a push to main', () => {
      expect(pushSteps).toHaveLength(1);
      const condition = /^\s*if:\s*(.+)$/m.exec(push)?.[1] ?? '';
      expect(condition).toContain('inputs.publish');
      expect(condition).toContain("github.event_name == 'push'");
      expect(condition).toContain("github.ref == 'refs/heads/main'");
    });

    it.each(EXPECTED_TARGETS)(
      'pushes the checked image of target %s to its own repository in the registry',
      (target) => {
        expect(namedTargets(push, /fluvo-\$\{?target\}?/)).toContain(target);
        expect(push).toMatch(/ghcr\.io\/\$\{?owner\}?\/fluvo-/);
        const fromBuild = push.includes(`steps.${buildId}.outputs.${target}_id`);
        const fromIidFile = /\$\{?target\}?\.iid/.test(push);
        expect(fromBuild || fromIidFile).toBe(true);
      },
    );

    // Ein Auffang-Zweig gäbe einem Ziel die Kennung eines anderen: Hochgeladen würde das falsche Image,
    // und der Digest-Abgleich bestünde trotzdem, weil er gegen dieselbe Kennung vergleicht.
    it('assigns no image id in a catch-all branch', () => {
      expect(push).not.toMatch(/(?:\belse|\*\))\s*;?\s*id=/);
    });

    it('compares the registry digest with the checked image id and fails otherwise', () => {
      expect(push).toMatch(/imagetools inspect/);
      expect(push).toContain('.config.digest');
      expect(push).toMatch(/exit 1/);
    });
  });
});

// Migration 0055 vergibt der Betreiber-Rolle Rechte und Policies, und der Umbau-Läufer bricht ohne sie ab
// (ADR 0069 A). Jeder Workflow, der eine Datenbank mit Skript 20 einrichtet und danach migriert, legt deshalb
// auch die Betreiber-Rolle mit Skript 40 an, bevor migriert wird.
describe('workflows that set up a database', () => {
  const dir = fileURLToPath(new URL('../../.github/workflows/', import.meta.url));
  const withRoles = readdirSync(dir)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }))
    .filter(({ text }) => text.includes('20-fluvo-roles.sh'))
    .map(({ file, text }) => ({ file, steps: steps(text) }));

  it('include the image build', () => {
    expect(withRoles.map(({ file }) => file)).toContain('image-build.yml');
  });

  it.each(withRoles.map(({ file, steps: s }) => [file, s]))(
    '%s creates the operator role after the roles and before migrating',
    (_file, s) => {
      const at = (pattern) => s.findIndex((step) => pattern.test(step));
      const roles = at(/20-fluvo-roles\.sh/);
      const operator = at(/40-fluvo-operator-role\.sh/);
      const migrate = at(
        /tools\/image-check\/cli\.mjs\s+\S+\s+ops(?=\s|$)|\bpnpm (?:check|test:db)\b/m,
      );
      expect(operator).toBeGreaterThan(roles);
      expect(migrate).toBeGreaterThan(operator);
      expect(s[operator]).toMatch(/-e FLOVU_OPERATOR_PASSWORD\b/);
    },
  );
});

describe('image.yml', () => {
  const pullRequest = /^\s{2}pull_request:\s*$([\s\S]*?)^\s{2}push:\s*$/m.exec(image)?.[1] ?? '';
  const push = /^\s{2}push:\s*$([\s\S]*?)^\S/m.exec(image)?.[1] ?? '';

  it('runs on a pull request that changes the backup program', () => {
    expect(pullRequest).toMatch(/^\s*-\s*['"]?apps\/backup\/\*\*['"]?\s*$/m);
  });

  it('does not leave changes of the backup program out of the run on main', () => {
    expect(push).toMatch(/^\s*-\s*['"]\*\*['"]\s*$/m);
    expect(push).not.toMatch(/!apps\/backup/);
  });
});
