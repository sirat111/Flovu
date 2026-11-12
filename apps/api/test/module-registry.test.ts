import { describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../src/modules.js';

// `apps/api` ist die einzige Stelle, die Module am Verteiler anmeldet (ADR 0056 Punkt 4). Der Server
// meldet das Druck-Modul unter seinem Entitlement-Schluessel an.

describe('module registry of the server', () => {
  it('registers the printing module under its key, once', () => {
    const keys = createModuleRegistry()
      .modules()
      .map((module) => module.key);
    expect(keys).toEqual(['printing']);
  });

  it('builds a fresh registry each time, so two apps never share handlers', () => {
    expect(createModuleRegistry()).not.toBe(createModuleRegistry());
  });
});
