import { describe, expect, it } from 'vitest';
import { jsonLog } from '../src/log.ts';

// Jede Meldung ist eine JSON-Zeile mit Zeit und festem Ereignisnamen, damit Docker sie zeilenweise
// sammelt und der Betrieb nach Ereignissen filtern kann.

function capture(times: readonly string[]): { lines: string[]; log: ReturnType<typeof jsonLog> } {
  const lines: string[] = [];
  let call = 0;
  const now = (): Date => {
    const time = times[Math.min(call, times.length - 1)];
    call += 1;
    if (time === undefined) throw new Error('no time configured');
    return new Date(time);
  };
  return { lines, log: jsonLog((line) => lines.push(line), now) };
}

function parsed(line: string | undefined): unknown {
  if (line === undefined) throw new Error('no line written');
  return JSON.parse(line);
}

describe('jsonLog', () => {
  it('writes one JSON line with time and event', () => {
    const { lines, log } = capture(['2026-11-16T01:00:00.000Z']);
    log('run_started');
    expect(lines).toHaveLength(1);
    expect(parsed(lines[0])).toEqual({ time: '2026-11-16T01:00:00.000Z', event: 'run_started' });
  });

  it('starts with time and event so the lines read the same way', () => {
    const { lines, log } = capture(['2026-11-16T01:00:00.000Z']);
    log('run_started', { step: 'dump' });
    expect(lines[0]?.startsWith('{"time":"2026-11-16T01:00:00.000Z","event":"run_started"')).toBe(
      true,
    );
  });

  it('adds the fields with their types', () => {
    const { lines, log } = capture(['2026-11-16T01:07:00.000Z']);
    log('run_succeeded', {
      name: 'fluvo-fluvo-20261116T010000Z.dump.age',
      bytes: 123_456,
      tables: 42,
      compared: true,
    });
    expect(parsed(lines[0])).toEqual({
      time: '2026-11-16T01:07:00.000Z',
      event: 'run_succeeded',
      name: 'fluvo-fluvo-20261116T010000Z.dump.age',
      bytes: 123_456,
      tables: 42,
      compared: true,
    });
  });

  it('keeps a field with a line break on one line', () => {
    const { lines, log } = capture(['2026-11-16T01:00:00.000Z']);
    log('run_failed', { step: 'restore', reason: 'first\nsecond' });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.replace(/\n$/, '')).not.toContain('\n');
    expect(parsed(lines[0])).toMatchObject({ reason: 'first\nsecond' });
  });

  it('reads the clock on every message', () => {
    const { lines, log } = capture(['2026-11-16T01:00:00.000Z', '2026-11-16T01:05:00.000Z']);
    log('run_started');
    log('compare_skipped');
    expect(lines.map((line) => parsed(line))).toEqual([
      { time: '2026-11-16T01:00:00.000Z', event: 'run_started' },
      { time: '2026-11-16T01:05:00.000Z', event: 'compare_skipped' },
    ]);
  });
});
