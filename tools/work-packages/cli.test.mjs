import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGES = join(HERE, '..', '..', 'docs', 'arbeitspakete');

function backlog(...args) {
  const result = spawnSync(process.execPath, [join(HERE, 'cli.mjs'), ...args], {
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  const ids = [...result.stdout.matchAll(/^\| (?:[\d.]+|—) \| \[(AP-\d+)\]/gm)].map(
    (match) => match[1],
  );
  return { ids, text: result.stdout };
}

describe('backlog command', () => {
  it('lists every package file exactly once with --alle', () => {
    const expected = readdirSync(PACKAGES).flatMap((name) => name.match(/^AP-\d+/) ?? []);
    expect(backlog('--alle').ids.toSorted()).toEqual(expected.toSorted());
  });

  it('shows only open packages by default and counts the rest', () => {
    const open = backlog();
    const all = backlog('--alle');
    expect(open.ids.length).toBeGreaterThan(0);
    expect(open.ids.length).toBeLessThan(all.ids.length);
    expect(open.text).toContain(
      `${open.ids.length} offen, ${all.ids.length - open.ids.length} abgeschlossen`,
    );
  });
});
