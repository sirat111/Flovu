import { describe, expect, it } from 'vitest';
import {
  countDeliverySetupImport,
  CsvReadErrorSchema,
  DELIVERY_SETUP_ISSUE_TEXT,
  DeliverySetupImportCountsSchema,
  DELIVERY_ZONES_SHEET,
  DeliverySetupSheetSchema,
  DeliveryZonesHintReasonSchema,
  DeliveryZonesHintSchema,
  DeliveryZonesImportPlanSchema,
  DeliveryZonesIssueReasonSchema,
  DeliveryZonesIssueSchema,
  ImportSheetSchema,
  MAX_IMPORT_DELIVERY_ZONES,
  MAX_OPENING_WINDOWS_PER_DAY,
  OPENING_HOURS_SHEET,
  OpeningHoursHintReasonSchema,
  OpeningHoursHintSchema,
  OpeningHoursImportPlanSchema,
  OpeningHoursIssueReasonSchema,
  OpeningHoursIssueSchema,
  PlannedDeliveryZoneSchema,
  PlannedOpeningDaySchema,
} from '@fluvo/schemas';

// Formate der zwei freiwilligen Dateien im Kunden-Ordner neben Speisekarte und Stammdaten: `lieferzonen.csv` (eine
// Zeile je Zone, ADR 0053) und `oeffnungszeiten.csv` (eine Zeile je Fenster). Eigene Blatt-Liste, damit der Quell-Hash
// der Karte unverändert bleibt. Meldungen nennen Datei, Excel-Zeile, Spalte und Grund, nie einen Zelleninhalt.
// Erfundene Orte.

const ZONE_SOURCE = { sheet: 'lieferzonen.csv', row: 2 } as const;
const HOURS_SOURCE = { sheet: 'oeffnungszeiten.csv', row: 2 } as const;

const zone = (overrides: Record<string, unknown> = {}) => ({
  name: 'Musterdorf',
  postal_code: '01067',
  min_order_cents: 1500,
  delivery_fee_cents: 250,
  delivery_time_minutes: 45,
  source: ZONE_SOURCE,
  ...overrides,
});

const window = (open: string, close: string) => ({ open, close, source: HOURS_SOURCE });

// Sieben Tage in der Reihenfolge 0 = Sonntag … 6 = Samstag, Montag mit einem Fenster.
const week = () =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    windows: weekday === 1 ? [window('11:00', '22:00')] : [],
  }));

describe('Blätter der Einrichtung', () => {
  it('nennt die zwei Dateien', () => {
    expect(DELIVERY_ZONES_SHEET).toBe('lieferzonen.csv');
    expect(OPENING_HOURS_SHEET).toBe('oeffnungszeiten.csv');
    expect(DeliverySetupSheetSchema.options).toEqual(['lieferzonen.csv', 'oeffnungszeiten.csv']);
  });

  it('hält die zwei Dateien aus den Blättern der Speisekarte heraus, deren Liste den Quell-Hash bestimmt', () => {
    expect(ImportSheetSchema.options).not.toContain('lieferzonen.csv');
    expect(ImportSheetSchema.options).not.toContain('oeffnungszeiten.csv');
    expect(ImportSheetSchema.options).toEqual([
      'kategorien.csv',
      'gerichte.csv',
      'extras.csv',
      'pflichtauswahl.csv',
    ]);
  });

  it('begrenzt die Zahl der Zonen einer Datei', () => {
    expect(MAX_IMPORT_DELIVERY_ZONES).toBe(200);
  });
});

describe('Gründe und Texte', () => {
  const ZONE_ISSUES = [
    ...CsvReadErrorSchema.options,
    'header_mismatch',
    'too_many_issues',
    'too_many_zones',
    'zone_name_invalid',
    'zone_name_duplicate',
    'postal_code_invalid',
    'amount_missing',
    'amount_invalid',
    'delivery_time_invalid',
  ];
  const ZONE_HINTS = ['no_rows', 'postal_code_short'];
  const HOURS_ISSUES = [
    ...CsvReadErrorSchema.options,
    'header_mismatch',
    'too_many_issues',
    'weekday_invalid',
    'time_invalid',
    'window_same_times',
    'window_cutoff_inside',
    'window_overlap',
    'too_many_windows',
  ];
  const HOURS_HINTS = ['no_rows', 'holiday_row_ignored', 'day_closed'];

  it('kennt die Gründe der Lieferzonen, getrennt nach Fehlern und Hinweisen', () => {
    expect([...DeliveryZonesIssueReasonSchema.options].sort()).toEqual([...ZONE_ISSUES].sort());
    expect([...DeliveryZonesHintReasonSchema.options].sort()).toEqual([...ZONE_HINTS].sort());
  });

  it('kennt die Gründe der Öffnungszeiten, getrennt nach Fehlern und Hinweisen', () => {
    expect([...OpeningHoursIssueReasonSchema.options].sort()).toEqual([...HOURS_ISSUES].sort());
    expect([...OpeningHoursHintReasonSchema.options].sort()).toEqual([...HOURS_HINTS].sort());
  });

  it('hat einen Text für jeden Grund und jeden Hinweis beider Dateien, und nur für diese', () => {
    const all = new Set([...ZONE_ISSUES, ...ZONE_HINTS, ...HOURS_ISSUES, ...HOURS_HINTS]);
    expect(Object.keys(DELIVERY_SETUP_ISSUE_TEXT).sort()).toEqual([...all].sort());
    for (const [reason, text] of Object.entries(DELIVERY_SETUP_ISSUE_TEXT)) {
      expect(text.trim(), reason).not.toBe('');
    }
  });
});

describe('Meldungen der Lieferzonen', () => {
  it('nehmen Datei, Zeile, Spalte und Grund an', () => {
    for (const column of [
      'Ortsteil',
      'PLZ',
      'Mindestbestellwert',
      'Liefergebühr',
      'Lieferzeit',
      'F',
      'AB',
      null,
    ]) {
      expect(
        DeliveryZonesIssueSchema.safeParse({
          sheet: 'lieferzonen.csv',
          row: 2,
          column,
          reason: 'amount_invalid',
        }).success,
        String(column),
      ).toBe(true);
    }
    expect(
      DeliveryZonesHintSchema.safeParse({
        sheet: 'lieferzonen.csv',
        row: 3,
        column: 'PLZ',
        reason: 'postal_code_short',
      }).success,
    ).toBe(true);
    expect(
      DeliveryZonesHintSchema.safeParse({
        sheet: 'lieferzonen.csv',
        row: null,
        column: null,
        reason: 'no_rows',
      }).success,
    ).toBe(true);
  });

  it('lehnen eine fremde Datei, einen fremden Grund, eine fremde Kopfzelle und ein weiteres Feld ab', () => {
    const base = { sheet: 'lieferzonen.csv', row: 2, column: 'PLZ', reason: 'postal_code_invalid' };
    expect(DeliveryZonesIssueSchema.safeParse(base).success).toBe(true);
    for (const wrong of [
      { ...base, sheet: 'oeffnungszeiten.csv' },
      { ...base, sheet: 'gerichte.csv' },
      { ...base, reason: 'value_invalid' },
      { ...base, reason: 'postal_code_short' },
      { ...base, column: 'Geheimspalte' },
      { ...base, column: 'Tag' },
      { ...base, row: 0 },
      { ...base, value: '01067' },
    ]) {
      expect(DeliveryZonesIssueSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
    expect(
      DeliveryZonesHintSchema.safeParse({
        sheet: 'lieferzonen.csv',
        row: null,
        column: null,
        reason: 'no_rows',
        weekday: 1,
      }).success,
    ).toBe(false);
    expect(
      DeliveryZonesHintSchema.safeParse({ ...base, reason: 'postal_code_invalid' }).success,
    ).toBe(false);
  });
});

describe('Meldungen der Öffnungszeiten', () => {
  it('nehmen Datei, Zeile, Spalte und Grund an, ein Ruhetag-Hinweis dazu den Wochentag', () => {
    for (const column of ['Tag', 'Von', 'Bis', 'D', null]) {
      expect(
        OpeningHoursIssueSchema.safeParse({
          sheet: 'oeffnungszeiten.csv',
          row: 2,
          column,
          reason: 'time_invalid',
        }).success,
        String(column),
      ).toBe(true);
    }
    for (const weekday of [0, 6]) {
      expect(
        OpeningHoursHintSchema.safeParse({
          sheet: 'oeffnungszeiten.csv',
          row: null,
          column: null,
          reason: 'day_closed',
          weekday,
        }).success,
      ).toBe(true);
    }
    expect(
      OpeningHoursHintSchema.safeParse({
        sheet: 'oeffnungszeiten.csv',
        row: 4,
        column: 'Tag',
        reason: 'holiday_row_ignored',
      }).success,
    ).toBe(true);
  });

  it('lehnen eine fremde Datei, einen fremden Grund, eine fremde Kopfzelle und einen ungültigen Wochentag ab', () => {
    const base = { sheet: 'oeffnungszeiten.csv', row: 2, column: 'Von', reason: 'time_invalid' };
    expect(OpeningHoursIssueSchema.safeParse(base).success).toBe(true);
    for (const wrong of [
      { ...base, sheet: 'lieferzonen.csv' },
      { ...base, reason: 'amount_invalid' },
      { ...base, reason: 'day_closed' },
      { ...base, column: 'Geheimspalte' },
      { ...base, column: 'PLZ' },
      { ...base, value: '11:00' },
      { ...base, weekday: 1 },
    ]) {
      expect(OpeningHoursIssueSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
    const closed = {
      sheet: 'oeffnungszeiten.csv',
      row: null,
      column: null,
      reason: 'day_closed',
    };
    for (const weekday of [-1, 7, 1.5]) {
      expect(OpeningHoursHintSchema.safeParse({ ...closed, weekday }).success).toBe(false);
    }
    expect(OpeningHoursHintSchema.safeParse({ ...closed, weekday: 2, extra: true }).success).toBe(
      false,
    );
  });
});

describe('Plan der Lieferzonen', () => {
  it('nimmt Zonen in der Form der Kern-Befehle an, mit Quelle', () => {
    expect(DeliveryZonesImportPlanSchema.safeParse({ zones: [] }).success).toBe(true);
    expect(
      DeliveryZonesImportPlanSchema.safeParse({
        zones: [zone(), zone({ name: 'Beispielhausen', delivery_time_minutes: null })],
      }).success,
    ).toBe(true);
    expect(PlannedDeliveryZoneSchema.safeParse(zone({ min_order_cents: 0 })).success).toBe(true);
  });

  it('lehnt Werte ab, die die Kern-Befehle nicht schreiben könnten', () => {
    for (const wrong of [
      zone({ name: '' }),
      zone({ postal_code: '' }),
      zone({ min_order_cents: -1 }),
      zone({ delivery_fee_cents: 2.5 }),
      zone({ delivery_time_minutes: 0 }),
      zone({ source: { sheet: 'oeffnungszeiten.csv', row: 2 } }),
      zone({ comment: 'erfunden' }),
    ]) {
      expect(PlannedDeliveryZoneSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
    const { delivery_time_minutes: _omitted, ...withoutTime } = zone();
    expect(PlannedDeliveryZoneSchema.safeParse(withoutTime).success).toBe(false);
  });

  it('hält die Obergrenze der Zonen', () => {
    const zones = Array.from({ length: MAX_IMPORT_DELIVERY_ZONES + 1 }, (_, i) =>
      zone({ name: `Musterdorf ${i}`, source: { sheet: 'lieferzonen.csv', row: i + 2 } }),
    );
    expect(DeliveryZonesImportPlanSchema.safeParse({ zones }).success).toBe(false);
    expect(
      DeliveryZonesImportPlanSchema.safeParse({ zones: zones.slice(0, MAX_IMPORT_DELIVERY_ZONES) })
        .success,
    ).toBe(true);
  });
});

describe('Plan der Öffnungszeiten', () => {
  it('nimmt genau sieben Tage an, jeden Wochentag einmal, Ruhetag mit leeren Fenstern', () => {
    expect(OpeningHoursImportPlanSchema.safeParse({ days: week() }).success).toBe(true);
    const closed = week().map((day) => ({ ...day, windows: [] }));
    expect(OpeningHoursImportPlanSchema.safeParse({ days: closed }).success).toBe(true);
  });

  it('lehnt sechs Tage, acht Tage und einen doppelten Wochentag ab', () => {
    const days = week();
    expect(OpeningHoursImportPlanSchema.safeParse({ days: days.slice(1) }).success).toBe(false);
    expect(
      OpeningHoursImportPlanSchema.safeParse({ days: [...days, { weekday: 3, windows: [] }] })
        .success,
    ).toBe(false);
    const doubled = days.map((day) => (day.weekday === 0 ? { ...day, weekday: 1 } : day));
    expect(OpeningHoursImportPlanSchema.safeParse({ days: doubled }).success).toBe(false);
  });

  it('nimmt Uhrzeiten nur als HH:MM an, wie der Kern-Befehl sie schreibt', () => {
    for (const [open, close] of [
      ['17:00', '00:00'],
      ['17:00', '01:00'],
      ['09:30', '14:00'],
    ] as const) {
      expect(
        PlannedOpeningDaySchema.safeParse({ weekday: 5, windows: [window(open, close)] }).success,
        `${open}-${close}`,
      ).toBe(true);
    }
    for (const [open, close] of [
      ['9:30', '14:00'],
      ['11:00:00', '14:00'],
      ['11:00', '24:00'],
      ['25:00', '14:00'],
    ] as const) {
      expect(
        PlannedOpeningDaySchema.safeParse({ weekday: 5, windows: [window(open, close)] }).success,
        `${open}-${close}`,
      ).toBe(false);
    }
  });

  it('hält 24:00 im Text zu gleichen Zeiten fest', () => {
    expect(DELIVERY_SETUP_ISSUE_TEXT.window_same_times).toContain('24:00');
  });

  it('lehnt einen Wochentag außerhalb von 0 bis 6, zu viele Fenster und weitere Felder ab', () => {
    for (const weekday of [-1, 7]) {
      expect(PlannedOpeningDaySchema.safeParse({ weekday, windows: [] }).success).toBe(false);
    }
    const many = Array.from({ length: MAX_OPENING_WINDOWS_PER_DAY + 1 }, (_, i) =>
      window(`${String(10 + i).padStart(2, '0')}:00`, `${String(10 + i).padStart(2, '0')}:30`),
    );
    expect(PlannedOpeningDaySchema.safeParse({ weekday: 1, windows: many }).success).toBe(false);
    expect(
      PlannedOpeningDaySchema.safeParse({
        weekday: 1,
        windows: many.slice(0, MAX_OPENING_WINDOWS_PER_DAY),
      }).success,
    ).toBe(true);
    expect(
      PlannedOpeningDaySchema.safeParse({ weekday: 1, windows: [], closed: true }).success,
    ).toBe(false);
    expect(
      PlannedOpeningDaySchema.safeParse({
        weekday: 1,
        windows: [{ ...window('11:00', '14:00'), note: 'erfunden' }],
      }).success,
    ).toBe(false);
    expect(
      PlannedOpeningDaySchema.safeParse({
        weekday: 1,
        windows: [{ open: '11:00', close: '14:00', source: ZONE_SOURCE }],
      }).success,
    ).toBe(false);
  });
});

describe('Zählung der Einrichtung', () => {
  it('zählt Zonen, Zonen ohne Lieferzeit, offene Tage und Fenster', () => {
    const zones = {
      zones: [
        zone(),
        zone({ name: 'Beispielhausen', delivery_time_minutes: null }),
        zone({ name: 'Probestadt', delivery_time_minutes: null }),
      ],
    };
    const days = week().map((day) =>
      day.weekday === 5
        ? { ...day, windows: [window('11:00', '14:00'), window('17:00', '22:00')] }
        : day,
    );
    const counts = countDeliverySetupImport(zones, { days });
    expect(counts).toEqual({ zones: 3, zones_without_time: 2, open_days: 2, windows: 3 });
    expect(DeliverySetupImportCountsSchema.safeParse(counts).success).toBe(true);
  });

  it('zählt einen fehlenden Teil und eine Woche nur mit Ruhetagen als null', () => {
    const empty = { zones: 0, zones_without_time: 0, open_days: 0, windows: 0 };
    expect(countDeliverySetupImport(null, null)).toEqual(empty);
    const closed = week().map((day) => ({ ...day, windows: [] }));
    expect(countDeliverySetupImport({ zones: [] }, { days: closed })).toEqual(empty);
    expect(countDeliverySetupImport({ zones: [zone()] }, null)).toEqual({ ...empty, zones: 1 });
    expect(countDeliverySetupImport(null, { days: week() })).toEqual({
      ...empty,
      open_days: 1,
      windows: 1,
    });
  });
});
