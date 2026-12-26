import { expect, it } from 'vitest';
import { nodeCrashHint } from './node-crash-hint.mjs';

it.each(['v24.0.0', 'v24.14.1', 'v24.15.9'])(
  'Windows mit Node %s: nennt Absturz und Abhilfe',
  (version) => {
    const hint = nodeCrashHint({ platform: 'win32', version });
    expect(hint).toContain(version);
    expect(hint).toContain('3221226505');
    expect(hint).toContain('24.16');
    // Der Absturz erklärt nur die abgestürzte Datei, keinen anderen roten Test.
    expect(hint).toMatch(/nicht geprüft/);
    expect(hint).toMatch(/Andere rote Tests bleiben rot/);
  },
);

it.each([
  ['win32', 'v24.16.0'],
  ['win32', 'v25.0.0'],
  ['win32', 'v26.1.0'],
  ['linux', 'v24.14.1'],
])('%s mit Node %s: kein Hinweis', (platform, version) => {
  expect(nodeCrashHint({ platform, version })).toBeUndefined();
});
