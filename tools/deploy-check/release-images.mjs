// Die Images von `pnpm check:deploy` (stack.mjs): fünf Fassungen des Programms, dazu Umbau und Sicherung, lokal gebaut und
// per Digest ansprechbar. Eigene Datei, weil der Bau vor dem Wegwerf-„Server“ liegt und dessen Zustand nicht braucht.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TAGS = {
  A: 'fluvo-app:deploy-check-a',
  B: 'fluvo-app:deploy-check-b',
  C: 'fluvo-app:deploy-check-c',
  D: 'fluvo-app:deploy-check-d',
  E: 'fluvo-app:deploy-check-e',
  ops: 'fluvo-ops:deploy-check',
  backup: 'fluvo-backup:deploy-check',
};

const BUILD_TIMEOUT_MS = 1_800_000;

/** Baut alle Images; `run` ruft Docker auf, `versions` nennt die Fassungen A und B. */
export async function buildImages({ run, root, tmp, versions }) {
  const builds = [
    ['app', TAGS.A, ['--build-arg', `FLOVU_APP_VERSION=${versions.A}`]],
    ['app', TAGS.B, ['--build-arg', `FLOVU_APP_VERSION=${versions.B}`]],
    ['ops', TAGS.ops, []],
    ['backup', TAGS.backup, []],
  ];
  for (const [target, tag, extra] of builds) {
    console.log(`…      Image ${tag} bauen`);
    await run(['build', '--target', target, ...extra, '-t', tag, root], {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
  }
  // Fassung C: das Programm von B, das startet, aber nie antwortet — die Gesundheitsprüfung schlägt fehl.
  const context = join(tmp, 'broken-app');
  mkdirSync(context);
  writeFileSync(
    join(context, 'Dockerfile'),
    `FROM ${TAGS.B}\nCMD ["node", "-e", "setInterval(() => {}, 3600000)"]\n`,
  );
  console.log(`…      Image ${TAGS.C} bauen (nie gesund)`);
  await run(['build', '-t', TAGS.C, context], { timeoutMs: BUILD_TIMEOUT_MS });
  // Fassungen D und E: das Programm von B, je mit eigenem Digest — genug Fassungen, damit deploy.sh aufräumt.
  for (const name of ['D', 'E']) {
    const dir = join(tmp, `app-${name}`);
    mkdirSync(dir);
    writeFileSync(join(dir, 'Dockerfile'), `FROM ${TAGS.B}\nLABEL flovu.deploy-check="${name}"\n`);
    console.log(`…      Image ${TAGS[name]} bauen`); // fluvo-pii-ok: Name eines Wegwerf-Images
    await run(['build', '-t', TAGS[name], dir], { timeoutMs: BUILD_TIMEOUT_MS });
  }
}

// `<repo>@sha256:…` eines lokalen Images. Ohne containerd-Bildspeicher haben lokal gebaute Images keinen.
export async function digestOf(run, tag) {
  const out = await run(['image', 'inspect', '--format', '{{json .RepoDigests}}', tag]);
  const repo = tag.slice(0, tag.indexOf(':'));
  const digests = JSON.parse(out.stdout.trim()) ?? [];
  const match = digests.find((entry) => new RegExp(`^${repo}@sha256:[0-9a-f]{64}$`).test(entry));
  if (match === undefined) {
    throw new Error(
      `${tag}: kein lokaler Digest — Docker mit containerd-Bildspeicher nötig ` +
        '(daemon.json: "features": {"containerd-snapshotter": true}).',
    );
  }
  return match;
}
