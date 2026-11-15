import { describe, expect, it } from 'vitest';
import { createContainerRegistry, verdict } from './containers.mjs';

describe('createContainerRegistry', () => {
  it('removes every container that is still tracked', async () => {
    const removed = [];
    const registry = createContainerRegistry(async (name) => {
      removed.push(name);
    });
    registry.track('a');
    registry.track('b');
    registry.track('c');
    registry.release('b');
    await registry.removeAll();
    expect(removed).toEqual(['a', 'c']);
    expect(registry.size()).toBe(0);
  });

  it('keeps removing the others when one removal fails and reports the failed names', async () => {
    const removed = [];
    const registry = createContainerRegistry(async (name) => {
      if (name === 'a') throw new Error('kaputt');
      removed.push(name);
    });
    registry.track('a');
    registry.track('b');
    expect(await registry.removeAll()).toEqual(['a']);
    expect(removed).toEqual(['b']);
  });

  it('keeps a container whose removal failed, so that the next clean-up tries again', async () => {
    let fail = true;
    const removed = [];
    const registry = createContainerRegistry(async (name) => {
      if (fail) throw new Error('kaputt');
      removed.push(name);
    });
    registry.track('a');
    expect(await registry.removeAll()).toEqual(['a']);
    fail = false;
    expect(await registry.removeAll()).toEqual([]);
    expect(removed).toEqual(['a']);
  });

  it('names containers so that they can be found again', () => {
    const registry = createContainerRegistry(async () => {});
    const name = registry.newName();
    expect(name).toMatch(/^fluvo-image-check-[0-9a-f]{12}$/);
    expect(registry.newName()).not.toBe(name);
  });

  // Nach einem Signal darf kein neuer Container mehr entstehen; die schon gemerkten werden noch entfernt.
  it('refuses new containers after a stop but still removes the tracked ones', async () => {
    const removed = [];
    const registry = createContainerRegistry(async (name) => {
      removed.push(name);
    });
    registry.track('a');
    expect(registry.stopped()).toBe(false);
    registry.stop();
    expect(registry.stopped()).toBe(true);
    expect(() => registry.track('b')).toThrow();
    await registry.removeAll();
    expect(removed).toEqual(['a']);
  });
});

describe('verdict', () => {
  it('passes without failures and without leftover containers', () => {
    expect(verdict({ target: 'app', failures: 0, leftover: [] })).toEqual({
      lines: ['Image (app) bestanden.'],
      exitCode: 0,
    });
  });

  it('fails when a container could not be removed, even if every check passed', () => {
    expect(verdict({ target: 'ops', failures: 0, leftover: ['fluvo-image-check-abc'] })).toEqual({
      lines: [
        'FEHLER Container fluvo-image-check-abc ließ sich nicht entfernen — von Hand entfernen.',
        'Image (ops): 1 Fehler.',
      ],
      exitCode: 1,
    });
  });

  it('counts failed checks and leftover containers together', () => {
    expect(verdict({ target: 'app', failures: 2, leftover: ['x'] }).lines.at(-1)).toBe(
      'Image (app): 3 Fehler.',
    );
  });

  it('ends with 130 after an interruption from outside', () => {
    expect(verdict({ target: 'app', failures: 0, leftover: [], interrupted: true })).toEqual({
      lines: ['Image (app): abgebrochen von außen.'],
      exitCode: 130,
    });
  });
});
