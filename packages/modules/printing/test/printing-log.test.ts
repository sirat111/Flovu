import { afterEach, describe, expect, it, vi } from 'vitest';
import { warnChangedBonSkipped, warnReprintSkipped } from '../src/printing-log.js';

// Warnzeile eines entfallenen Nachdrucks (Regel 8): genau eine JSON-Zeile auf stderr mit festem Code, Grund und
// Kennungen, nie Name, Rufnummer, Adresse oder Bon-Inhalt. IDs erfunden.

const IDS = {
  tenant_id: '0a11ce00-0000-4000-8000-0000000000a1',
  order_id: '0a11ce00-0000-4000-8000-0000000000d4',
  event_id: '0a11ce00-0000-4000-8000-0000000000e5',
  copy_label: 'station',
} as const;

describe('warnReprintSkipped', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['open_copy_job', 'no_printer', 'order_cancelled'] as const)(
    'writes one JSON line with the reason %s and the ids only',
    (reason) => {
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

      warnReprintSkipped(reason, IDS);

      const lines = write.mock.calls.map(([chunk]) => String(chunk));
      expect(lines).toHaveLength(1);
      expect(lines[0]?.endsWith('\n')).toBe(true);
      expect(JSON.parse(lines[0] ?? '')).toEqual({
        level: 'warn',
        event: 'print_reprint_skipped',
        reason,
        ...IDS,
      });
    },
  );
});

// Ebenso für einen geänderten Bon, der für ein Exemplar entfiel (FA-06 4e): eigener Code, sonst dieselbe Form.
describe('warnChangedBonSkipped', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['open_copy_job', 'no_printer', 'order_cancelled'] as const)(
    'writes one JSON line with the reason %s and the ids only',
    (reason) => {
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

      warnChangedBonSkipped(reason, IDS);

      const lines = write.mock.calls.map(([chunk]) => String(chunk));
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? '')).toEqual({
        level: 'warn',
        event: 'print_changed_bon_skipped',
        reason,
        ...IDS,
      });
    },
  );
});
