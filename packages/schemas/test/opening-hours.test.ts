import { describe, expect, it } from 'vitest';
// Datenformen der Oeffnungszeiten und der datierten Ausnahmen (AP-020, Plan B1; K5 `opening_hours`,
// `closures`, FA-18 Runde 61). `tenant_id` ist eine reine DB-Spalte und steht hier NICHT; `.strict()`
// lehnt unbekannte Felder ab. Rot aus dem richtigen Grund, solange die Schemas fehlen (Phase 3).
import { OpeningHoursSchema, ClosureSchema } from '@fluvo/schemas';

const WINDOW = {
  id: '55555555-5555-4555-8555-555555555551',
  weekday: 2,
  open_time: '11:00',
  close_time: '22:00',
} as const;

describe('OpeningHoursSchema', () => {
  it('accepts a normal weekday window', () => {
    expect(OpeningHoursSchema.safeParse(WINDOW).success).toBe(true);
  });

  it('accepts weekday 0 and weekday 6 (both ends of the range)', () => {
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, weekday: 0 }).success).toBe(true);
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, weekday: 6 }).success).toBe(true);
  });

  it('rejects a weekday outside 0..6', () => {
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, weekday: 7 }).success).toBe(false);
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, weekday: -1 }).success).toBe(false);
  });

  it('rejects a fractional weekday', () => {
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, weekday: 2.5 }).success).toBe(false);
  });

  it('accepts a window that crosses midnight (close_time < open_time, FA-18 Runde 61)', () => {
    // Fr 17:00–02:00: die Form erlaubt es; die „ueber Mitternacht"-Bedeutung liegt in isOpenAt.
    expect(
      OpeningHoursSchema.safeParse({
        ...WINDOW,
        weekday: 5,
        open_time: '17:00',
        close_time: '02:00',
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(OpeningHoursSchema.safeParse({ ...WINDOW, surprise: 1 }).success).toBe(false);
  });
});

const CLOSURE = {
  id: '66666666-6666-4666-8666-666666666661',
  kind: 'ruhetag',
  date_from: '2026-10-06',
  date_to: '2026-10-06',
  special_open: null,
  special_close: null,
} as const;

describe('ClosureSchema', () => {
  it('accepts a rest day (ruhetag) with null special times', () => {
    expect(ClosureSchema.safeParse(CLOSURE).success).toBe(true);
  });

  // Anforderung geändert (Prüfrunde 1 AP-020): `sonderzeit` braucht beide Zeiten (diskriminierte
  // Union), die drei Ganztags-Arten bleiben ohne.
  it('accepts all four kinds', () => {
    for (const kind of ['ruhetag', 'urlaub', 'feiertag'] as const) {
      expect(ClosureSchema.safeParse({ ...CLOSURE, kind }).success).toBe(true);
    }
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'sonderzeit',
        special_open: '12:00',
        special_close: '15:00',
      }).success,
    ).toBe(true);
  });

  it('accepts a sonderzeit with special open/close times', () => {
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'sonderzeit',
        special_open: '12:00',
        special_close: '15:00',
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown kind', () => {
    expect(ClosureSchema.safeParse({ ...CLOSURE, kind: 'holiday' }).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(ClosureSchema.safeParse({ ...CLOSURE, surprise: 1 }).success).toBe(false);
  });
});

// Nachbesserung Phase 2: `special_open`/`special_close` sind AN DIE ART gekoppelt. Eine flache Form,
// die beide Zeiten unabhaengig von `kind` nullable laesst, nimmt unvollstaendige/widerspruechliche
// Saetze an. Die Form soll eine DISKRIMINIERTE UNION auf `kind` sein: `sonderzeit` BRAUCHT beide
// Zeiten; `ruhetag|urlaub|feiertag` DUERFEN keine haben. Verlangt geaendertes Verhalten → die beiden
// Ablehnungen muessen zuerst rot sein; die beiden Zulassungen belegen die gueltigen Formen.
describe('ClosureSchema — special times are coupled to kind (discriminated union)', () => {
  it('rejects a sonderzeit WITHOUT special_open/special_close (ROT bis Union)', () => {
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'sonderzeit',
        special_open: null,
        special_close: null,
      }).success,
    ).toBe(false);
  });

  it('rejects a ruhetag WITH special times set (ROT bis Union)', () => {
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'ruhetag',
        special_open: '20:00',
        special_close: '22:00',
      }).success,
    ).toBe(false);
  });

  it('accepts a sonderzeit WITH both special times', () => {
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'sonderzeit',
        special_open: '12:00',
        special_close: '15:00',
      }).success,
    ).toBe(true);
  });

  it('accepts an urlaub WITHOUT special times', () => {
    expect(
      ClosureSchema.safeParse({
        ...CLOSURE,
        kind: 'urlaub',
        special_open: null,
        special_close: null,
      }).success,
    ).toBe(true);
  });
});
