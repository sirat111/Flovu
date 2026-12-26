import { describe, expect, it } from 'vitest';
import { DockerTimeout } from './docker.mjs';
import { PULL_PAUSES_MS, ensurePulled, failureReason } from './pull.mjs';

const REFERENCE = `node:24-erfunden@sha256:${'a'.repeat(64)}`;
const HICCUP = {
  code: 1,
  stdout: '',
  stderr:
    'Error response from daemon: Get "https://registry.invalid/v2/": net/http: TLS handshake timeout\n',
};
// Mit einem langen Namen steht das entscheidende Wort hinter der gekürzten Anzeige.
const LONG_NAME = `registry.invalid/${'ordner/'.repeat(15)}node@sha256:${'a'.repeat(64)}`;
const LOADED = { code: 0, stdout: `${REFERENCE}\n`, stderr: '' };

/** Docker am Ersatz: Das Image fehlt, jedes Laden liefert (oder wirft) die nächste Antwort. */
function setup(pulls, { present = false, beforeAttempt = () => {} } = {}) {
  const calls = [];
  const pauses = [];
  const notes = [];
  const answers = [...pulls];
  const deps = {
    docker: async (args) => {
      calls.push(args);
      if (args[0] !== 'pull') return { code: present ? 0 : 1, stdout: '', stderr: '' };
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    },
    sleep: async (ms) => {
      pauses.push(ms);
    },
    note: (text) => notes.push(text),
    beforeAttempt,
  };
  return { deps, pauses, notes, pulls: () => calls.filter((args) => args[0] === 'pull') };
}

describe('ensurePulled', () => {
  it('loads nothing when the image is already there', async () => {
    const world = setup([], { present: true });
    expect(await ensurePulled(REFERENCE, world.deps)).toEqual({ ok: true });
    expect(world.pulls()).toEqual([]);
  });

  it('loads a missing image once when that works', async () => {
    const world = setup([LOADED]);
    expect(await ensurePulled(REFERENCE, world.deps)).toEqual({ ok: true });
    expect(world.pulls()).toEqual([['pull', '--quiet', REFERENCE]]);
    expect(world.pauses).toEqual([]);
  });

  it('tries again after a short network failure, with a growing pause', async () => {
    const world = setup([HICCUP, HICCUP, LOADED]);
    expect(await ensurePulled(REFERENCE, world.deps)).toEqual({ ok: true });
    expect(world.pulls()).toHaveLength(3);
    expect(world.pauses).toEqual(PULL_PAUSES_MS);
    expect(world.pauses[1]).toBeGreaterThan(world.pauses[0]);
    // Jeder Fehlversuch steht mit Grund in der Ausgabe, auch wenn der nächste gelingt.
    expect(world.notes).toHaveLength(2);
    expect(world.notes[0]).toContain('TLS handshake timeout');
  });

  it('counts a load that exceeds its deadline as a failed attempt', async () => {
    const world = setup([new DockerTimeout('pull', 300_000), LOADED]);
    expect(await ensurePulled(REFERENCE, world.deps)).toEqual({ ok: true });
    expect(world.notes[0]).toContain('docker pull nach 300 s');
  });

  it('gives up after three attempts and blames network or registry, not the checked image', async () => {
    const world = setup([HICCUP, HICCUP, HICCUP, LOADED]);
    const result = await ensurePulled(REFERENCE, world.deps);
    expect(result.ok).toBe(false);
    expect(world.pulls()).toHaveLength(3);
    expect(result.reason).toContain(REFERENCE);
    expect(result.reason).toContain('TLS handshake timeout');
    expect(result.reason).toMatch(/Netz oder Registry/);
    expect(result.reason).toMatch(/kein Befund am geprüften Image/);
  });

  it.each([
    ['manifest unknown', 'Error response from daemon: manifest unknown: manifest unknown'],
    [
      'a missing repository',
      "Error response from daemon: pull access denied for erfunden, repository does not exist or may require 'docker login'",
    ],
    [
      'an unknown digest, as docker with the containerd store words it',
      `Error response from daemon: failed to resolve reference "${LONG_NAME}": ${LONG_NAME}: not found`,
    ],
  ])('does not repeat an answer that stays the same: %s', async (_label, stderr) => {
    const world = setup([{ code: 1, stdout: '', stderr }, LOADED]);
    const result = await ensurePulled(REFERENCE, world.deps);
    expect(result.ok).toBe(false);
    expect(world.pulls()).toHaveLength(1);
    expect(result.reason).toMatch(/Dockerfile/);
    expect(result.reason).not.toMatch(/Netz oder Registry/);
  });

  it('tries again when the registry itself could not be reached', async () => {
    const stderr =
      'Error response from daemon: failed to resolve reference "registry.invalid/node:1": failed to do request: Head "https://registry.invalid/v2/node/manifests/1": dial tcp: lookup registry.invalid: no such host';
    const world = setup([{ code: 1, stdout: '', stderr }, LOADED]);
    expect(await ensurePulled(REFERENCE, world.deps)).toEqual({ ok: true });
    expect(world.pulls()).toHaveLength(2);
  });

  it.each([
    ['the disk is full', 'write /var/lib/docker/tmp/x: no space left on device'],
    [
      'its service does not run',
      'failed to connect to the docker API at npipe:////./pipe/erfunden; check if the path is correct and if the daemon is running',
    ],
  ])('names the local docker service when %s', async (_label, stderr) => {
    const world = setup([{ code: 1, stdout: '', stderr }, LOADED]);
    const result = await ensurePulled(REFERENCE, world.deps);
    expect(result.ok).toBe(false);
    expect(world.pulls()).toHaveLength(1);
    expect(result.reason).toMatch(/Docker auf diesem Rechner/);
  });

  it('starts no further attempt once the run was interrupted', async () => {
    let attempts = 0;
    const world = setup([HICCUP, LOADED], {
      beforeAttempt: () => {
        attempts += 1;
        if (attempts > 1) throw new Error('von außen abgebrochen.');
      },
    });
    await expect(ensurePulled(REFERENCE, world.deps)).rejects.toThrow('von außen abgebrochen.');
    expect(world.pulls()).toHaveLength(1);
  });

  it('passes an unexpected error on instead of repeating it', async () => {
    const world = setup([new TypeError('kaputt'), LOADED]);
    await expect(ensurePulled(REFERENCE, world.deps)).rejects.toThrow(TypeError);
    expect(world.pulls()).toHaveLength(1);
  });
});

describe('failureReason', () => {
  it('takes the last line docker wrote', () => {
    expect(failureReason({ code: 125, stderr: 'Unable to find image\ndocker: EOF.\n\n' })).toBe(
      'docker: EOF.',
    );
  });

  it('skips the usage hint docker appends', () => {
    expect(
      failureReason({
        code: 125,
        stderr: "docker: No such image: x\n\nRun 'docker run --help' for more information\n",
      }),
    ).toBe('docker: No such image: x');
  });

  it('drops the query of an address, which can carry a signed access', () => {
    const reason = failureReason({
      code: 1,
      stderr: 'Get "https://cdn.invalid/blob?X-Signature=erfunden&Expires=1": EOF',
    });
    expect(reason).toBe('Get "https://cdn.invalid/blob": EOF');
  });

  it.each([
    [
      'proxyconnect: "http://name:wert@proxy.invalid:3128": EOF',
      'proxyconnect: "http://proxy.invalid:3128": EOF',
    ],
    [
      'Get "https://name:we@rt@registry.invalid/v2/?a=b": EOF',
      'Get "https://registry.invalid/v2/": EOF',
    ],
    [
      'Get "https://wert@registry.invalid/v2/node@sha256:0": EOF',
      'Get "https://registry.invalid/v2/node@sha256:0": EOF',
    ],
  ])('drops the login part of an address: %s', (stderr, expected) => {
    expect(failureReason({ code: 1, stderr })).toBe(expected);
  });

  it('names the exit code when docker wrote nothing, and never a wall of text', () => {
    expect(failureReason({ code: 1, stderr: '' })).toBe('ohne Meldung, Exit-Code 1');
    expect(failureReason({ code: 1, stderr: 'x'.repeat(5_000) }).length).toBeLessThanOrEqual(301);
  });
});
