import { describe, expect, it } from 'vitest';
import { planDeliveryZonesImport } from '@fluvo/core';
import {
  DeliveryZonesHintSchema,
  DeliveryZonesImportPlanSchema,
  DeliveryZonesIssueSchema,
  MAX_IMPORT_DELIVERY_ZONES,
  MAX_IMPORT_ISSUES_PER_SHEET,
} from '@fluvo/schemas';

// Lieferzonen eines neuen Restaurants aus `lieferzonen.csv`: eine Zeile je Zone (Ortsteil mit genau einer PLZ,
// ADR 0053), gelesen wie die Dateien der Speisekarte. Rein und ohne Datenbank. Geprüft wird mit den Regeln des
// Zonen-Befehls; das Raster der Lieferzeit prüft erst der Kern beim Schreiben. Die Datei ist freiwillig. Meldungen
// nennen Datei, Excel-Zeile, Spalte und Grund, nie einen Zelleninhalt. Erfundene Orte und Postleitzahlen.

const HEADER = 'Ortsteil;PLZ;Mindestbestellwert;Liefergebühr;Lieferzeit';
const BERLIN = { timezone: 'Europe/Berlin' } as const;
const VIENNA = { timezone: 'Europe/Vienna' } as const;
// Als Zeichencode, damit die unsichtbaren Zeichen im Quelltext sichtbar bleiben.
const BOM = String.fromCharCode(0xfeff);
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const NO_BREAK_SPACE = String.fromCharCode(0x00a0);

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const csv = (...lines: string[]): Uint8Array => bytes(`${lines.join('\r\n')}\r\n`);

const issue = (row: number | null, column: string | null, reason: string) => ({
  sheet: 'lieferzonen.csv',
  row,
  column,
  reason,
});

const zone = (
  row: number,
  name: string,
  postal_code: string,
  min_order_cents: number,
  delivery_fee_cents: number,
  delivery_time_minutes: number | null,
) => ({
  name,
  postal_code,
  min_order_cents,
  delivery_fee_cents,
  delivery_time_minutes,
  source: { sheet: 'lieferzonen.csv', row },
});

type Result = ReturnType<typeof planDeliveryZonesImport>;

function zonesOf(result: Result) {
  if (!result.ok) throw new Error(`expected a plan, got ${JSON.stringify(result.errors)}`);
  if (result.plan === null) throw new Error('expected a plan, got none');
  return result.plan.zones;
}

function errorsOf(result: Result) {
  if (result.ok) throw new Error('expected findings');
  return result.errors;
}

// Eine Zeile mit gültigen Werten; einzelne Zellen lassen sich ersetzen.
function line(
  cells: Partial<
    Record<'Ortsteil' | 'PLZ' | 'Mindestbestellwert' | 'Liefergebühr' | 'Lieferzeit', string>
  > = {},
): string {
  const values = {
    Ortsteil: 'Musterdorf',
    PLZ: '01067',
    Mindestbestellwert: '15,00',
    Liefergebühr: '2,50',
    Lieferzeit: '45',
    ...cells,
  };
  return [
    values.Ortsteil,
    values.PLZ,
    values.Mindestbestellwert,
    values.Liefergebühr,
    values.Lieferzeit,
  ].join(';');
}

describe('planDeliveryZonesImport: Datei fehlt oder ist leer', () => {
  it('liefert ohne Datei keinen Plan, keinen Fehler und keinen Hinweis', () => {
    expect(planDeliveryZonesImport(undefined, BERLIN)).toEqual({ ok: true, plan: null, hints: [] });
  });

  it('liefert bei nur einer Kopfzeile einen leeren Plan mit dem Hinweis, dass keine Zeile da ist', () => {
    expect(planDeliveryZonesImport(csv(HEADER), BERLIN)).toEqual({
      ok: true,
      plan: { zones: [] },
      hints: [issue(null, null, 'no_rows')],
    });
  });

  it('meldet eine leere Datei oder eine nur mit Leerzeilen als unpassenden Kopf', () => {
    for (const file of [new Uint8Array(), bytes('\r\n\r\n')]) {
      expect(errorsOf(planDeliveryZonesImport(file, BERLIN))).toEqual([
        issue(1, null, 'header_mismatch'),
      ]);
    }
  });
});

describe('planDeliveryZonesImport: Zonen lesen', () => {
  it('liest eine Zone je Zeile mit Cent-Beträgen und Minuten, mit Quellzeile', () => {
    const result = planDeliveryZonesImport(
      csv(HEADER, line(), 'Beispielhausen;01069;20;3,5;60'),
      BERLIN,
    );
    expect(result).toEqual({
      ok: true,
      plan: {
        zones: [
          zone(2, 'Musterdorf', '01067', 1500, 250, 45),
          zone(3, 'Beispielhausen', '01069', 2000, 350, 60),
        ],
      },
      hints: [],
    });
    if (result.ok && result.plan !== null) {
      expect(DeliveryZonesImportPlanSchema.safeParse(result.plan).success).toBe(true);
    }
  });

  it('nimmt null als gültigen Betrag und Beträge mit Eurozeichen und Punkt', () => {
    expect(
      zonesOf(
        planDeliveryZonesImport(
          csv(HEADER, line({ Mindestbestellwert: '0', Liefergebühr: '2.50 €' })),
          BERLIN,
        ),
      ),
    ).toEqual([zone(2, 'Musterdorf', '01067', 0, 250, 45)]);
  });

  it('nimmt Tabellen an, wie Programme sie schreiben: BOM, Komma, andere Reihenfolge, Groß/klein, Hinweisspalte', () => {
    const expected = [zone(2, 'Musterdorf', '01067', 1500, 250, 45)];
    const variants = [
      bytes(`${BOM}${HEADER}\r\n${line()}\r\n`),
      csv('Ortsteil,PLZ,Mindestbestellwert,Liefergebühr,Lieferzeit', 'Musterdorf,01067,15,2.50,45'),
      csv('Lieferzeit;Liefergebühr;PLZ;Ortsteil;Mindestbestellwert', '45;2,50;01067;Musterdorf;15'),
      csv('ORTSTEIL;plz;MindestBestellwert;LIEFERGEBÜHR;lieferzeit', line()),
      csv(`${HEADER};Hinweis`, `${line()};erfundener Hinweis`),
      csv(`Hinweis;${HEADER}`, `erfundener Hinweis;${line()}`),
      // Leerzeilen am Ende, wie Excel sie oft schreibt.
      bytes(`${HEADER}\n${line()}\n\n;;;;\n`),
    ];
    for (const file of variants) {
      expect(zonesOf(planDeliveryZonesImport(file, BERLIN))).toEqual(expected);
    }
  });

  it('entfernt Leerzeichen am Rand von Ortsteil, PLZ, Beträgen und Lieferzeit', () => {
    expect(
      zonesOf(
        planDeliveryZonesImport(csv(HEADER, '  Musterdorf ; 01067 ; 15 ;2,50 ; 45 '), BERLIN),
      ),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, 45)]);
  });

  it('nimmt ohne Spalte Lieferzeit und bei leerer Lieferzeit keine Lieferzeit an, keinen Standardwert', () => {
    expect(
      zonesOf(
        planDeliveryZonesImport(
          csv('Ortsteil;PLZ;Mindestbestellwert;Liefergebühr', 'Musterdorf;01067;15;2,50'),
          BERLIN,
        ),
      ),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, null)]);
    expect(
      zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Lieferzeit: '  ' })), BERLIN)),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, null)]);
  });

  it('liest die Lieferzeit als Zahl oder mit „min“, Groß/klein und Leerzeichen egal', () => {
    for (const text of ['45', '45 min', '45min', '45 Min', '45  MIN', ' 45 min ']) {
      expect(
        zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Lieferzeit: text })), BERLIN)),
        text,
      ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, 45)]);
    }
  });

  it('prüft das Raster der Lieferzeit nicht, das macht der Kern beim Schreiben', () => {
    expect(
      zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Lieferzeit: '37' })), BERLIN)),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, 37)]);
    expect(
      zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Lieferzeit: '1440' })), BERLIN)),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1500, 250, 1440)]);
  });

  it('erlaubt dieselbe PLZ in mehreren Zeilen (ADR 0053)', () => {
    expect(
      zonesOf(
        planDeliveryZonesImport(
          csv(
            HEADER,
            line(),
            line({ Ortsteil: 'Beispielhausen' }),
            line({ Ortsteil: 'Probestadt' }),
          ),
          BERLIN,
        ),
      ).map((z) => [z.name, z.postal_code]),
    ).toEqual([
      ['Musterdorf', '01067'],
      ['Beispielhausen', '01067'],
      ['Probestadt', '01067'],
    ]);
  });

  it('nimmt genau die Obergrenze an Zonen an', () => {
    const rows = Array.from({ length: MAX_IMPORT_DELIVERY_ZONES }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}` }),
    );
    expect(zonesOf(planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN))).toHaveLength(
      MAX_IMPORT_DELIVERY_ZONES,
    );
  });
});

describe('planDeliveryZonesImport: Postleitzahl', () => {
  it('weist auf eine vierstellige PLZ in Deutschland hin und übernimmt die Zone unverändert', () => {
    const result = planDeliveryZonesImport(
      csv(HEADER, line(), line({ Ortsteil: 'Beispielhausen', PLZ: '1069' })),
      BERLIN,
    );
    expect(result).toEqual({
      ok: true,
      plan: {
        zones: [
          zone(2, 'Musterdorf', '01067', 1500, 250, 45),
          zone(3, 'Beispielhausen', '1069', 1500, 250, 45),
        ],
      },
      hints: [issue(3, 'PLZ', 'postal_code_short')],
    });
  });

  it('nennt bei zu vielen Zonen Hinweise nur für die Zeilen bis zur Obergrenze', () => {
    const rows = Array.from({ length: MAX_IMPORT_DELIVERY_ZONES + 1 }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}`, PLZ: '1067' }),
    );
    const result = planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN);
    expect(result.ok).toBe(false);
    expect(result.hints).toHaveLength(MAX_IMPORT_DELIVERY_ZONES);
    expect(result.hints.every((hint) => hint.reason === 'postal_code_short')).toBe(true);
    expect(result.hints.at(-1)?.row).toBe(MAX_IMPORT_DELIVERY_ZONES + 1);
  });

  it('prüft eine viel zu lange Datei nicht Zeile für Zeile weiter', () => {
    const rows = Array.from({ length: 300 }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}`, PLZ: '1067' }),
    );
    const result = planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN);
    expect(errorsOf(result)).toEqual([issue(null, null, 'too_many_zones')]);
    expect(result.hints.length).toBeLessThanOrEqual(MAX_IMPORT_DELIVERY_ZONES);
    expect(result.hints.length).toBeLessThan(rows.length);
  });

  it('nennt jeden Hinweis ohne eigene Obergrenze, solange die Zonen in die Grenze passen', () => {
    const rows = Array.from({ length: MAX_IMPORT_DELIVERY_ZONES }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}`, PLZ: '1067' }),
    );
    const result = planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN);
    expect(result.ok).toBe(true);
    expect(result.hints).toHaveLength(MAX_IMPORT_DELIVERY_ZONES);
  });

  it('weist außerhalb von Deutschland und bei anderen Formen nicht darauf hin', () => {
    expect(planDeliveryZonesImport(csv(HEADER, line({ PLZ: '1010' })), VIENNA)).toEqual({
      ok: true,
      plan: { zones: [zone(2, 'Musterdorf', '1010', 1500, 250, 45)] },
      hints: [],
    });
    for (const postal of ['01067', '106', 'A-1010', '1O67']) {
      const result = planDeliveryZonesImport(csv(HEADER, line({ PLZ: postal })), BERLIN);
      expect(result.ok, postal).toBe(true);
      expect(result.hints, postal).toEqual([]);
    }
  });

  it('meldet eine leere PLZ oder eine, die der Zonen-Befehl ablehnt', () => {
    for (const postal of [
      '',
      '   ',
      '9'.repeat(21),
      `01\u0007067`,
      `01${ZERO_WIDTH_SPACE}067`,
      `01${NO_BREAK_SPACE}067`,
    ]) {
      expect(
        errorsOf(planDeliveryZonesImport(csv(HEADER, line({ PLZ: postal })), BERLIN)),
        JSON.stringify(postal),
      ).toEqual([issue(2, 'PLZ', 'postal_code_invalid')]);
    }
  });
});

describe('planDeliveryZonesImport: Ortsteil', () => {
  it('meldet einen leeren, zu langen oder unsichtbare Zeichen tragenden Ortsteil', () => {
    for (const name of [
      '',
      '   ',
      'M'.repeat(101),
      'Muster\u0007dorf',
      `Muster${ZERO_WIDTH_SPACE}dorf`,
    ]) {
      expect(
        errorsOf(planDeliveryZonesImport(csv(HEADER, line({ Ortsteil: name })), BERLIN)),
        JSON.stringify(name),
      ).toEqual([issue(2, 'Ortsteil', 'zone_name_invalid')]);
    }
  });

  it('nimmt einen Ortsteil von genau hundert Zeichen an', () => {
    const name = 'M'.repeat(100);
    expect(zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Ortsteil: name })), BERLIN))).toEqual(
      [zone(2, name, '01067', 1500, 250, 45)],
    );
  });

  it('meldet einen doppelten Ortsteil an der späteren Zeile, verglichen wie die Zuordnung einer Adresse', () => {
    const composed = 'Müllerheim';
    const decomposed = 'Müllerheim';
    expect(
      errorsOf(
        planDeliveryZonesImport(
          csv(
            HEADER,
            line(),
            line({ Ortsteil: composed, PLZ: '01069' }),
            line({ Ortsteil: ' musterdorf ', PLZ: '01069' }),
            line({ Ortsteil: decomposed }),
            line({ Ortsteil: 'MÜLLERHEIM' }),
          ),
          BERLIN,
        ),
      ),
    ).toEqual([
      issue(4, 'Ortsteil', 'zone_name_duplicate'),
      issue(5, 'Ortsteil', 'zone_name_duplicate'),
      issue(6, 'Ortsteil', 'zone_name_duplicate'),
    ]);
  });
});

describe('planDeliveryZonesImport: Beträge und Lieferzeit', () => {
  it('meldet einen fehlenden Mindestbestellwert und eine fehlende Liefergebühr', () => {
    expect(
      errorsOf(
        planDeliveryZonesImport(
          csv(HEADER, line({ Mindestbestellwert: '' }), line({ Liefergebühr: '  ' })),
          BERLIN,
        ),
      ),
    ).toEqual([
      issue(2, 'Mindestbestellwert', 'amount_missing'),
      issue(3, 'Liefergebühr', 'amount_missing'),
    ]);
  });

  it('meldet einen Betrag, der kein Eurobetrag ist, negativ ist oder über der Grenze des Zonen-Befehls liegt', () => {
    for (const amount of ['-1', 'zwei', '2,505', '1.250,00', '10000,01', '€€2']) {
      expect(
        errorsOf(
          planDeliveryZonesImport(
            csv(HEADER, line({ Mindestbestellwert: amount }), line({ Liefergebühr: amount })),
            BERLIN,
          ),
        ),
        amount,
      ).toEqual([
        issue(2, 'Mindestbestellwert', 'amount_invalid'),
        issue(3, 'Liefergebühr', 'amount_invalid'),
      ]);
    }
  });

  it('nimmt die Grenze des Zonen-Befehls selbst an', () => {
    expect(
      zonesOf(planDeliveryZonesImport(csv(HEADER, line({ Mindestbestellwert: '10000' })), BERLIN)),
    ).toEqual([zone(2, 'Musterdorf', '01067', 1_000_000, 250, 45)]);
  });

  it('meldet eine Lieferzeit, die keine positive ganze Zahl im Bereich des Zonen-Befehls ist', () => {
    for (const time of ['0', '-5', '45,5', '45.5', 'bald', 'min', '1441', '45 h', 'min 45']) {
      expect(
        errorsOf(planDeliveryZonesImport(csv(HEADER, line({ Lieferzeit: time })), BERLIN)),
        time,
      ).toEqual([issue(2, 'Lieferzeit', 'delivery_time_invalid')]);
    }
  });
});

describe('planDeliveryZonesImport: Kopfzeile und Lesefehler', () => {
  it('meldet eine fehlende Pflichtspalte bei ihrem Namen', () => {
    expect(
      errorsOf(
        planDeliveryZonesImport(
          csv('Ortsteil;PLZ;Mindestbestellwert', 'Musterdorf;01067;15'),
          BERLIN,
        ),
      ),
    ).toEqual([issue(1, 'Liefergebühr', 'header_mismatch')]);
    expect(errorsOf(planDeliveryZonesImport(csv('Lieferzeit;Hinweis', '45;x'), BERLIN))).toEqual([
      issue(1, 'Ortsteil', 'header_mismatch'),
      issue(1, 'PLZ', 'header_mismatch'),
      issue(1, 'Mindestbestellwert', 'header_mismatch'),
      issue(1, 'Liefergebühr', 'header_mismatch'),
    ]);
  });

  it('meldet eine fremde oder doppelte Spalte bei ihrem Buchstaben, nie mit ihrem Kopftext', () => {
    const unknown = planDeliveryZonesImport(csv(`${HEADER};Geheimspalte`, `${line()};x`), BERLIN);
    expect(errorsOf(unknown)).toEqual([issue(1, 'F', 'header_mismatch')]);
    expect(JSON.stringify(unknown)).not.toContain('Geheimspalte');

    expect(
      errorsOf(planDeliveryZonesImport(csv(`${HEADER};plz`, `${line()};01067`), BERLIN)),
    ).toEqual([issue(1, 'F', 'header_mismatch')]);
  });

  it('meldet einen Wert unter einer namenlosen Spalte bei ihrem Buchstaben, zusammen mit anderen Fehlern', () => {
    expect(errorsOf(planDeliveryZonesImport(csv(HEADER, `${line()};verirrt`), BERLIN))).toEqual([
      issue(2, 'F', 'header_mismatch'),
    ]);
    expect(
      errorsOf(
        planDeliveryZonesImport(
          csv(`${HEADER};`, `${line({ Liefergebühr: 'x' })};verirrt`),
          BERLIN,
        ),
      ),
    ).toEqual([issue(2, 'Liefergebühr', 'amount_invalid'), issue(2, 'F', 'header_mismatch')]);
  });

  it('meldet Lesefehler der Datei wie die übrigen Import-Dateien', () => {
    // „Ortsteil;PLZ" mit einem Umlaut in Windows-1252.
    const latin1 = new Uint8Array([0x4f, 0x72, 0x74, 0xe4, 0x3b, 0x50, 0x0a]);
    expect(errorsOf(planDeliveryZonesImport(latin1, BERLIN))).toEqual([
      issue(null, null, 'not_utf8'),
    ]);
    expect(errorsOf(planDeliveryZonesImport(csv(HEADER, `"${line()}`), BERLIN))).toEqual([
      issue(2, null, 'csv_malformed'),
    ]);
    expect(errorsOf(planDeliveryZonesImport(bytes(`${HEADER}\u0000\r\n`), BERLIN))).toEqual([
      issue(null, null, 'null_byte'),
    ]);
    expect(
      errorsOf(planDeliveryZonesImport(csv(HEADER + ';x'.repeat(100), line()), BERLIN)),
    ).toEqual([issue(1, null, 'too_many_columns')]);
  });

  it('meldet mehr Zonen als die Obergrenze für die ganze Datei', () => {
    const rows = Array.from({ length: MAX_IMPORT_DELIVERY_ZONES + 1 }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}` }),
    );
    expect(errorsOf(planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN))).toContainEqual(
      issue(null, null, 'too_many_zones'),
    );
  });
});

describe('planDeliveryZonesImport: alle Fehler auf einmal', () => {
  it('meldet jeden Fehler der Datei, nach Zeile und in der Spaltenfolge des Formats', () => {
    expect(
      errorsOf(
        planDeliveryZonesImport(
          csv(
            'Lieferzeit;Liefergebühr;Mindestbestellwert;PLZ;Ortsteil',
            '0;x;;;',
            '45;2,50;15;01067;Musterdorf',
            '45;2,50;15;01067;musterdorf',
            'bald;-1;y;01067;Beispielhausen',
          ),
          BERLIN,
        ),
      ),
    ).toEqual([
      issue(2, 'Ortsteil', 'zone_name_invalid'),
      issue(2, 'PLZ', 'postal_code_invalid'),
      issue(2, 'Mindestbestellwert', 'amount_missing'),
      issue(2, 'Liefergebühr', 'amount_invalid'),
      issue(2, 'Lieferzeit', 'delivery_time_invalid'),
      issue(4, 'Ortsteil', 'zone_name_duplicate'),
      issue(5, 'Mindestbestellwert', 'amount_invalid'),
      issue(5, 'Liefergebühr', 'amount_invalid'),
      issue(5, 'Lieferzeit', 'delivery_time_invalid'),
    ]);
  });

  it('bricht nach der Obergrenze an Fehlern mit einer Meldung für die ganze Datei ab', () => {
    // Je Zeile zwei Fehler, weniger Zeilen als Zonen erlaubt: Nur der Deckel der Meldungen greift.
    const rows = Array.from({ length: 120 }, (_, i) =>
      line({ Ortsteil: `Musterdorf ${i}`, Mindestbestellwert: 'x', Liefergebühr: 'y' }),
    );
    const errors = errorsOf(planDeliveryZonesImport(csv(HEADER, ...rows), BERLIN));
    expect(errors).toHaveLength(MAX_IMPORT_ISSUES_PER_SHEET + 1);
    expect(errors.at(-1)).toEqual(issue(null, null, 'too_many_issues'));
    expect(errors.filter((e) => e.reason === 'too_many_issues')).toHaveLength(1);
  });

  it('gibt auch neben Fehlern die Hinweise zurück', () => {
    const result = planDeliveryZonesImport(
      csv(HEADER, line({ PLZ: '1067' }), line({ Ortsteil: 'Beispielhausen', Liefergebühr: 'x' })),
      BERLIN,
    );
    expect(result).toEqual({
      ok: false,
      errors: [issue(3, 'Liefergebühr', 'amount_invalid')],
      hints: [issue(2, 'PLZ', 'postal_code_short')],
    });
  });
});

describe('planDeliveryZonesImport: Meldungen', () => {
  it('tragen nie einen Zelleninhalt', () => {
    const results = [
      planDeliveryZonesImport(
        csv(
          `${HEADER};Hinweis`,
          'Geheimort\u0007;Geheim-PLZ\u0007;Geheimbetrag;-7777;7777 Geheimminuten;Geheimhinweis',
          'Geheimdorf;9876;15;2,50;45;Geheimhinweis',
          'geheimdorf;9876;15;2,50;45;Geheimhinweis',
        ),
        BERLIN,
      ),
      planDeliveryZonesImport(csv(`${HEADER};Geheimkopf`, `${line()};Geheimwert`), BERLIN),
      planDeliveryZonesImport(csv(HEADER, `${line()};Geheimwert`), BERLIN),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const text = JSON.stringify(result.ok ? [] : [result.errors, result.hints]);
      for (const secret of ['Geheim', 'geheim', '7777', '9876']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('passen zur Form der Meldungen', () => {
    const result = planDeliveryZonesImport(
      csv(HEADER, line({ PLZ: '1067' }), '0;x;;;', `${line({ Ortsteil: 'Probestadt' })};verirrt`),
      BERLIN,
    );
    if (result.ok) throw new Error('expected findings');
    expect(result.errors.length).toBeGreaterThan(0);
    for (const finding of result.errors) {
      expect(DeliveryZonesIssueSchema.safeParse(finding).success, JSON.stringify(finding)).toBe(
        true,
      );
    }
    expect(result.hints.length).toBeGreaterThan(0);
    for (const finding of result.hints) {
      expect(DeliveryZonesHintSchema.safeParse(finding).success, JSON.stringify(finding)).toBe(
        true,
      );
    }
  });
});
