import { describe, expect, it } from 'vitest';
import { planOpeningHoursImport } from '@fluvo/core';
import {
  MAX_IMPORT_CSV_ROWS,
  MAX_IMPORT_ISSUES_PER_SHEET,
  MAX_OPENING_WINDOWS_PER_DAY,
  OpeningHoursHintSchema,
  OpeningHoursImportPlanSchema,
  OpeningHoursIssueSchema,
} from '@fluvo/schemas';

// Wochen-Öffnungszeiten eines neuen Restaurants aus `oeffnungszeiten.csv`: eine Zeile je Fenster, ein Tag oder ein
// Bereich von Tagen. Rein und ohne Datenbank. Die Fensterregeln (Von ungleich Bis, Tagesgrenze in keinem Fenster, keine
// Überschneidung in der Woche) sind die der Öffnungszeiten-Pflege (`openingWindowIssues`). Wochentag 0 = Sonntag.
// Ein Wochentag ohne Zeile ist Ruhetag. Die Datei ist freiwillig. Meldungen nennen Datei, Excel-Zeile, Spalte und
// Grund, nie einen Zelleninhalt.

const HEADER = 'Tag;Von;Bis';
const CUTOFF = { business_day_cutoff: '04:00' } as const;
const BOM = String.fromCharCode(0xfeff);

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const csv = (...lines: string[]): Uint8Array => bytes(`${lines.join('\r\n')}\r\n`);

const issue = (row: number | null, column: string | null, reason: string) => ({
  sheet: 'oeffnungszeiten.csv',
  row,
  column,
  reason,
});

const dayClosed = (weekday: number) => ({
  sheet: 'oeffnungszeiten.csv',
  row: null,
  column: null,
  reason: 'day_closed',
  weekday,
});

const win = (row: number, open: string, close: string) => ({
  open,
  close,
  source: { sheet: 'oeffnungszeiten.csv', row },
});

type PlannedWindow = ReturnType<typeof win>;

// Sieben Tage, 0 = Sonntag … 6 = Samstag; nicht genannte Tage sind Ruhetag.
function week(windows: Partial<Record<number, PlannedWindow[]>> = {}) {
  return {
    days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, windows: windows[weekday] ?? [] })),
  };
}

type Result = ReturnType<typeof planOpeningHoursImport>;

function planOf(result: Result) {
  if (!result.ok) throw new Error(`expected a plan, got ${JSON.stringify(result.errors)}`);
  if (result.plan === null) throw new Error('expected a plan, got none');
  return result.plan;
}

function errorsOf(result: Result) {
  if (result.ok) throw new Error('expected findings');
  return result.errors;
}

// Die Wochentage, an denen der Plan ein Fenster hat.
const openDays = (result: Result): number[] =>
  planOf(result)
    .days.filter((day) => day.windows.length > 0)
    .map((day) => day.weekday);

const plan = (...lines: string[]): Result => planOpeningHoursImport(csv(HEADER, ...lines), CUTOFF);

describe('planOpeningHoursImport: Datei fehlt oder ist leer', () => {
  it('liefert ohne Datei keinen Plan, keinen Fehler und keinen Hinweis', () => {
    expect(planOpeningHoursImport(undefined, CUTOFF)).toEqual({ ok: true, plan: null, hints: [] });
  });

  it('liefert bei nur einer Kopfzeile sieben Ruhetage mit einem einzigen Hinweis', () => {
    expect(plan()).toEqual({ ok: true, plan: week(), hints: [issue(null, null, 'no_rows')] });
  });

  it('meldet eine leere Datei oder eine nur mit Leerzeilen als unpassenden Kopf', () => {
    for (const file of [new Uint8Array(), bytes('\r\n\r\n')]) {
      expect(errorsOf(planOpeningHoursImport(file, CUTOFF))).toEqual([
        issue(1, null, 'header_mismatch'),
      ]);
    }
  });
});

describe('planOpeningHoursImport: Fenster lesen', () => {
  it('liest ein Fenster je Zeile und Tag, mit Quellzeile, sieben Tage von Sonntag an', () => {
    const result = plan(
      'Mo;11:00;22:00',
      'Di;11:00;14:00',
      'Di;17:00;22:00',
      'Mi;11:00;22:00',
      'Do;11:00;22:00',
      'Fr;17:00;01:00',
      'Sa;12:00;23:00',
      'So;12:00;21:00',
    );
    expect(result).toEqual({
      ok: true,
      plan: week({
        0: [win(9, '12:00', '21:00')],
        1: [win(2, '11:00', '22:00')],
        2: [win(3, '11:00', '14:00'), win(4, '17:00', '22:00')],
        3: [win(5, '11:00', '22:00')],
        4: [win(6, '11:00', '22:00')],
        5: [win(7, '17:00', '01:00')],
        6: [win(8, '12:00', '23:00')],
      }),
      hints: [],
    });
    expect(OpeningHoursImportPlanSchema.safeParse(planOf(result)).success).toBe(true);
  });

  it('setzt das Fenster eines Bereichs an jeden Tag des Bereichs', () => {
    expect(plan('Mo-Fr;11:00;14:00', 'Mo-Fr;17:00;22:00', 'Sa-So;12:00;23:00')).toEqual({
      ok: true,
      plan: week({
        0: [win(4, '12:00', '23:00')],
        1: [win(2, '11:00', '14:00'), win(3, '17:00', '22:00')],
        2: [win(2, '11:00', '14:00'), win(3, '17:00', '22:00')],
        3: [win(2, '11:00', '14:00'), win(3, '17:00', '22:00')],
        4: [win(2, '11:00', '14:00'), win(3, '17:00', '22:00')],
        5: [win(2, '11:00', '14:00'), win(3, '17:00', '22:00')],
        6: [win(4, '12:00', '23:00')],
      }),
      hints: [],
    });
  });

  it('erkennt Kurz- und Langnamen der Tage, Groß/klein egal, Kürzel auch mit Punkt', () => {
    const cases: readonly (readonly [string, number])[] = [
      ['Mo', 1],
      ['di', 2],
      ['MI', 3],
      ['Do.', 4],
      ['fr.', 5],
      ['Sa', 6],
      ['So', 0],
      ['Montag', 1],
      ['dienstag', 2],
      ['MITTWOCH', 3],
      ['Donnerstag', 4],
      ['Freitag', 5],
      ['Samstag', 6],
      ['Sonntag', 0],
      [' So ', 0],
    ];
    for (const [text, weekday] of cases) {
      expect(openDays(plan(`${text};11:00;22:00`)), text).toEqual([weekday]);
    }
  });

  it('erkennt Bereiche mit Bindestrich oder Halbgeviertstrich, mit Leerzeichen und vollen Namen', () => {
    for (const text of [
      'Mo-Fr',
      'Mo–Fr',
      'Mo - Fr',
      'mo – fr',
      'Montag-Freitag',
      'Montag – Freitag',
      'MO-FR',
    ]) {
      expect(openDays(plan(`${text};11:00;22:00`)), text).toEqual([1, 2, 3, 4, 5]);
    }
    expect(openDays(plan('Mo-So;11:00;22:00'))).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(openDays(plan('Sa-So;11:00;22:00'))).toEqual([0, 6]);
    expect(openDays(plan('Do-Sa;11:00;22:00'))).toEqual([4, 5, 6]);
  });

  it('meldet einen Tag, den es nicht gibt, und einen Bereich über Sonntag hinaus', () => {
    for (const text of [
      '',
      '  ',
      'Werktag',
      'Mon',
      'Monday',
      'Mo,Di',
      'Mo/Fr',
      '1',
      'Mo-',
      '-Fr',
      'Mo—Fr',
      'Sa-Mo',
      'Fr-Mo',
      'So-Mo',
      'Mo-Fr-So',
    ]) {
      expect(errorsOf(plan(`${text};11:00;22:00`)), JSON.stringify(text)).toEqual([
        issue(2, 'Tag', 'weekday_invalid'),
      ]);
    }
  });

  it('nimmt Tabellen an, wie Programme sie schreiben: BOM, Komma, andere Reihenfolge, Groß/klein, Hinweisspalte', () => {
    const expected = week({ 1: [win(2, '11:00', '22:00')] });
    const variants = [
      bytes(`${BOM}${HEADER}\r\nMo;11:00;22:00\r\n`),
      csv('Tag,Von,Bis', 'Mo,11:00,22:00'),
      csv('Bis;Tag;Von', '22:00;Mo;11:00'),
      csv('TAG;von;BIS', 'Mo;11:00;22:00'),
      csv(`${HEADER};Hinweis`, 'Mo;11:00;22:00;erfundener Hinweis'),
      bytes(`${HEADER}\nMo;11:00;22:00\n\n;;\n`),
    ];
    for (const file of variants) {
      expect(planOf(planOpeningHoursImport(file, CUTOFF)).days).toEqual(expected.days);
    }
  });
});

describe('planOpeningHoursImport: Ruhetage und Feiertage', () => {
  it('weist auf jeden Wochentag ohne Zeile als Ruhetag hin', () => {
    const result = plan('Mo-Fr;11:00;22:00');
    expect(result.ok).toBe(true);
    expect(planOf(result).days.filter((day) => day.windows.length === 0)).toEqual([
      { weekday: 0, windows: [] },
      { weekday: 6, windows: [] },
    ]);
    expect(result.hints).toHaveLength(2);
    expect(result.hints).toEqual(expect.arrayContaining([dayClosed(0), dayClosed(6)]));
  });

  it('übernimmt eine Feiertagszeile nicht und weist an ihrer Zeile darauf hin, egal was in Von und Bis steht', () => {
    expect(
      plan('Mo-So;11:00;22:00', 'Feiertag;;', 'feiertage;11:00;22:00', 'FEIERTAG;x;y'),
    ).toEqual({
      ok: true,
      plan: week({
        0: [win(2, '11:00', '22:00')],
        1: [win(2, '11:00', '22:00')],
        2: [win(2, '11:00', '22:00')],
        3: [win(2, '11:00', '22:00')],
        4: [win(2, '11:00', '22:00')],
        5: [win(2, '11:00', '22:00')],
        6: [win(2, '11:00', '22:00')],
      }),
      hints: [
        issue(3, 'Tag', 'holiday_row_ignored'),
        issue(4, 'Tag', 'holiday_row_ignored'),
        issue(5, 'Tag', 'holiday_row_ignored'),
      ],
    });
  });

  it('weist bei Fehlern in der Datei auf keinen Ruhetag hin, auf Feiertagszeilen weiter', () => {
    const result = plan('Mo-Fr;11:00;22:00', 'Werktag;11:00;22:00', 'Feiertag;;');
    expect(result).toEqual({
      ok: false,
      errors: [issue(3, 'Tag', 'weekday_invalid')],
      hints: [issue(4, 'Tag', 'holiday_row_ignored')],
    });
  });

  it('liefert bei nur Feiertagszeilen sieben Ruhetage, einen Hinweis je Zeile und dass keine Zeile übernommen wird', () => {
    expect(plan('Feiertag;;', 'Feiertage;11:00;22:00')).toEqual({
      ok: true,
      plan: week(),
      hints: [
        issue(null, null, 'no_rows'),
        issue(2, 'Tag', 'holiday_row_ignored'),
        issue(3, 'Tag', 'holiday_row_ignored'),
      ],
    });
  });

  it('nennt jeden Hinweis ohne Obergrenze', () => {
    const holidays = Array.from({ length: MAX_IMPORT_ISSUES_PER_SHEET + 50 }, () => 'Feiertag;;');
    const result = plan('Mo-So;11:00;22:00', ...holidays);
    expect(result.ok).toBe(true);
    expect(result.hints).toHaveLength(MAX_IMPORT_ISSUES_PER_SHEET + 50);
    expect(result.hints.every((hint) => hint.reason === 'holiday_row_ignored')).toBe(true);
  });
});

describe('planOpeningHoursImport: Uhrzeiten', () => {
  it('schreibt Uhrzeiten als HH:MM, auch aus H:MM und mit Sekunden null', () => {
    expect(planOf(plan('Mo;9:30;14:00:00', 'Di;7:15;9:45', 'Mi;11:00:00;22:00')).days).toEqual(
      week({
        1: [win(2, '09:30', '14:00')],
        2: [win(3, '07:15', '09:45')],
        3: [win(4, '11:00', '22:00')],
      }).days,
    );
  });

  it('liest 24:00 als Bis wie Mitternacht', () => {
    expect(planOf(plan('Fr;17:00;24:00')).days).toEqual(
      week({ 5: [win(2, '17:00', '00:00')] }).days,
    );
  });

  it('nimmt ein Fenster über Mitternacht an, solange die Tagesgrenze nicht darin liegt', () => {
    expect(planOf(plan('Sa;17:00;01:00', 'Fr;18:00;04:00')).days).toEqual(
      week({ 5: [win(3, '18:00', '04:00')], 6: [win(2, '17:00', '01:00')] }).days,
    );
  });

  it('meldet eine Uhrzeit, die keine ist, bei ihrer Spalte', () => {
    for (const time of [
      '',
      '11',
      '11.00',
      '11:0',
      '011:00',
      '25:00',
      '11:60',
      '11:00:30',
      '24:01',
      '-1:00',
      'elf',
    ]) {
      expect(errorsOf(plan(`Mo;${time};22:00`)), `Von ${time}`).toEqual([
        issue(2, 'Von', 'time_invalid'),
      ]);
      expect(errorsOf(plan(`Mo;11:00;${time}`)), `Bis ${time}`).toEqual([
        issue(2, 'Bis', 'time_invalid'),
      ]);
    }
  });

  it('nimmt 24:00 nicht als Beginn an', () => {
    expect(errorsOf(plan('Mo;24:00;02:00'))).toEqual([issue(2, 'Von', 'time_invalid')]);
  });
});

describe('planOpeningHoursImport: Fensterregeln der Öffnungszeiten-Pflege', () => {
  it('meldet ein Fenster mit gleichem Von und Bis an seiner Zeile, bei einem Bereich einmal', () => {
    expect(errorsOf(plan('Mo;11:00;11:00'))).toEqual([issue(2, null, 'window_same_times')]);
    expect(errorsOf(plan('Mo-Fr;11:00;11:00'))).toEqual([issue(2, null, 'window_same_times')]);
  });

  it('meldet ein Fenster, in dem die Tagesgrenze liegt, und nimmt eines an, das auf ihr beginnt oder endet', () => {
    expect(errorsOf(plan('Fr;17:00;05:00'))).toEqual([issue(2, null, 'window_cutoff_inside')]);
    expect(errorsOf(plan('Di;03:00;10:00'))).toEqual([issue(2, null, 'window_cutoff_inside')]);
    expect(plan('Fr;18:00;04:00', 'Mo;04:00;10:00').ok).toBe(true);
  });

  it('prüft gegen die Tagesgrenze des Restaurants', () => {
    const file = csv(HEADER, 'Fr;17:00;02:00');
    expect(planOpeningHoursImport(file, CUTOFF).ok).toBe(true);
    expect(errorsOf(planOpeningHoursImport(file, { business_day_cutoff: '01:00' }))).toEqual([
      issue(2, null, 'window_cutoff_inside'),
    ]);
  });

  it('meldet von zwei überlappenden Fenstern eines Tags das später beginnende, an seiner Zeile', () => {
    expect(errorsOf(plan('Mo;11:00;15:00', 'Mo;14:00;22:00'))).toEqual([
      issue(3, null, 'window_overlap'),
    ]);
    expect(errorsOf(plan('Mo;14:00;22:00', 'Mo;11:00;15:00'))).toEqual([
      issue(2, null, 'window_overlap'),
    ]);
  });

  it('meldet eine Überschneidung, die ein Bereich an einem seiner Tage erzeugt, einmal', () => {
    expect(errorsOf(plan('Mo-Fr;11:00;15:00', 'Mi;14:00;22:00'))).toEqual([
      issue(3, null, 'window_overlap'),
    ]);
  });

  it('nimmt Fenster an, die sich nur berühren', () => {
    expect(plan('Mo;11:00;14:00', 'Mo;14:00;22:00', 'Mo;22:00;02:00', 'Di;02:00;03:00').ok).toBe(
      true,
    );
  });

  it('meldet eine Überschneidung über Mitternacht in den Folgetag und von Samstag in den Sonntag an beiden Zeilen', () => {
    const noon = { business_day_cutoff: '12:00' };
    for (const lines of [
      ['Mo;22:00;03:00', 'Di;01:00;10:00'],
      ['Sa;22:00;03:00', 'So;01:00;10:00'],
    ]) {
      expect(
        errorsOf(planOpeningHoursImport(csv(HEADER, ...lines), noon)),
        lines.join(' | '),
      ).toEqual([issue(2, null, 'window_overlap'), issue(3, null, 'window_overlap')]);
    }
  });

  it(`nimmt höchstens ${MAX_OPENING_WINDOWS_PER_DAY} Fenster an einem Wochentag an`, () => {
    const rows = Array.from(
      { length: MAX_OPENING_WINDOWS_PER_DAY + 1 },
      (_, i) => `Mo;${String(8 + i).padStart(2, '0')}:00;${String(8 + i).padStart(2, '0')}:30`,
    );
    expect(plan(...rows.slice(0, MAX_OPENING_WINDOWS_PER_DAY)).ok).toBe(true);
    expect(errorsOf(plan(...rows))).toEqual([
      issue(MAX_OPENING_WINDOWS_PER_DAY + 2, null, 'too_many_windows'),
    ]);
  });

  it('prüft die Fenster der Woche nicht, wenn ein Tag zu viele hat', () => {
    // Jedes Fenster für sich ist gültig, zusammen überschneiden sie sich an jedem Tag.
    const rows = Array.from({ length: MAX_OPENING_WINDOWS_PER_DAY + 1 }, () => 'Mo-So;04:00;03:00');
    expect(errorsOf(plan(...rows))).toEqual([
      issue(MAX_OPENING_WINDOWS_PER_DAY + 2, null, 'too_many_windows'),
    ]);
  });

  it('meldet bei einer sehr langen Datei mit überlappenden Fenstern nur zu viele Fenster', () => {
    const rows = Array.from({ length: MAX_IMPORT_CSV_ROWS - 1 }, () => 'Mo-So;04:00;03:00');
    const errors = errorsOf(plan(...rows));
    expect(errors.map((e) => e.reason)).toContain('too_many_windows');
    for (const error of errors) {
      expect(['too_many_windows', 'too_many_issues']).toContain(error.reason);
    }
  });
});

describe('planOpeningHoursImport: Kopfzeile und Lesefehler', () => {
  it('meldet eine fehlende Pflichtspalte bei ihrem Namen', () => {
    expect(errorsOf(planOpeningHoursImport(csv('Tag;Von', 'Mo;11:00'), CUTOFF))).toEqual([
      issue(1, 'Bis', 'header_mismatch'),
    ]);
  });

  it('meldet eine fremde oder doppelte Spalte bei ihrem Buchstaben, nie mit ihrem Kopftext', () => {
    const unknown = planOpeningHoursImport(
      csv(`${HEADER};Geheimspalte`, 'Mo;11:00;22:00;x'),
      CUTOFF,
    );
    expect(errorsOf(unknown)).toEqual([issue(1, 'D', 'header_mismatch')]);
    expect(JSON.stringify(unknown)).not.toContain('Geheimspalte');
    expect(
      errorsOf(planOpeningHoursImport(csv(`${HEADER};Lieferzeit`, 'Mo;11:00;22:00;45'), CUTOFF)),
    ).toEqual([issue(1, 'D', 'header_mismatch')]);
    expect(
      errorsOf(planOpeningHoursImport(csv(`${HEADER};von`, 'Mo;11:00;22:00;12:00'), CUTOFF)),
    ).toEqual([issue(1, 'D', 'header_mismatch')]);
  });

  it('meldet einen Wert unter einer namenlosen Spalte bei ihrem Buchstaben', () => {
    expect(errorsOf(plan('Mo;11:00;22:00;verirrt'))).toEqual([issue(2, 'D', 'header_mismatch')]);
  });

  it('meldet Lesefehler der Datei wie die übrigen Import-Dateien', () => {
    // „Tag;Vön" mit einem Umlaut in Windows-1252.
    const latin1 = new Uint8Array([0x54, 0x61, 0x67, 0x3b, 0x56, 0xf6, 0x6e, 0x0a]);
    expect(errorsOf(planOpeningHoursImport(latin1, CUTOFF))).toEqual([
      issue(null, null, 'not_utf8'),
    ]);
    expect(errorsOf(plan('"Mo;11:00;22:00'))).toEqual([issue(2, null, 'csv_malformed')]);
  });
});

describe('planOpeningHoursImport: alle Fehler auf einmal', () => {
  it('meldet jeden Fehler der Datei, nach Zeile und in der Spaltenfolge des Formats', () => {
    expect(
      errorsOf(
        planOpeningHoursImport(
          csv('Bis;Von;Tag', '25:00;elf;Werktag', '22:00;11:00;Mo', 'x;11:00;Di'),
          CUTOFF,
        ),
      ),
    ).toEqual([
      issue(2, 'Tag', 'weekday_invalid'),
      issue(2, 'Von', 'time_invalid'),
      issue(2, 'Bis', 'time_invalid'),
      issue(4, 'Bis', 'time_invalid'),
    ]);
  });

  it('bricht nach der Obergrenze an Fehlern mit einer Meldung für die ganze Datei ab', () => {
    const rows = Array.from(
      { length: MAX_IMPORT_ISSUES_PER_SHEET + 50 },
      () => 'Werktag;11:00;22:00',
    );
    const errors = errorsOf(plan(...rows));
    expect(errors).toHaveLength(MAX_IMPORT_ISSUES_PER_SHEET + 1);
    expect(errors.at(-1)).toEqual(issue(null, null, 'too_many_issues'));
    expect(errors.filter((e) => e.reason === 'too_many_issues')).toHaveLength(1);
  });
});

describe('planOpeningHoursImport: Meldungen', () => {
  it('tragen nie einen Zelleninhalt', () => {
    const results = [
      planOpeningHoursImport(
        csv(
          `${HEADER};Hinweis`,
          'Geheimtag;Geheim:01;Geheim:02;Geheimhinweis',
          'Mo;12:34;12:34;Geheimhinweis',
          'Feiertag;Geheimzeit;;Geheimhinweis',
          'Di;13:57:42;22:00;Geheimhinweis',
        ),
        CUTOFF,
      ),
      planOpeningHoursImport(csv(`${HEADER};Geheimkopf`, 'Mo;11:00;22:00;Geheimwert'), CUTOFF),
      planOpeningHoursImport(csv(HEADER, 'Mo;11:00;22:00;Geheimwert'), CUTOFF),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const text = JSON.stringify(result.ok ? [] : [result.errors, result.hints]);
      for (const secret of ['Geheim', 'geheim', '12:34', '13:57']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('passen zur Form der Meldungen', () => {
    const result = plan(
      'Werktag;11:00;22:00',
      'Mo;11:00;11:00',
      'Di;elf;22:00',
      'Feiertag;;',
      'Mi;11:00;22:00;verirrt',
    );
    if (result.ok) throw new Error('expected findings');
    expect(result.errors.length).toBeGreaterThan(0);
    for (const finding of result.errors) {
      expect(OpeningHoursIssueSchema.safeParse(finding).success, JSON.stringify(finding)).toBe(
        true,
      );
    }
    const hints = [...result.hints, ...plan('Mo-Fr;11:00;22:00').hints];
    expect(hints.length).toBeGreaterThan(0);
    for (const finding of hints) {
      expect(OpeningHoursHintSchema.safeParse(finding).success, JSON.stringify(finding)).toBe(true);
    }
  });
});
