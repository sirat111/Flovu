import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { planTenantImport } from '@fluvo/core';
import {
  CsvReadErrorSchema,
  TENANT_SHEET,
  TENANT_SHEET_ISSUE_TEXT,
  TenantSheetColumnNameSchema,
  TenantSheetIssueSchema,
} from '@fluvo/schemas';

// Stammdaten eines neuen Restaurants aus `restaurant.csv`: Kopfzeile und genau eine Datenzeile, gelesen wie die
// Dateien der Speisekarte (UTF-8, `;` oder `,`). Rein und ohne Datenbank. Meldungen nennen Datei, Excel-Zeile,
// Spalte und Grund, nie einen Zelleninhalt. Erfundene Namen.

const NAME = 'Testlokal Probe (erfunden)';
const HEADER = 'Name;Zeitzone;Tagesgrenze';
// Als Zeichencode, damit die unsichtbaren Zeichen im Quelltext sichtbar bleiben.
const BOM = String.fromCharCode(0xfeff);
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const lines = (...all: string[]): Uint8Array => bytes(`${all.join('\r\n')}\r\n`);

// Die zweite Nummer zum Durchstellen ist Pflicht (Nachtrag ADR 0013, eigene Tests dazu in
// plan-tenant-import-transfer-phone.test.ts). Jede Datei hier traegt sie deshalb als erste Spalte (A), mit demselben
// Trennzeichen wie die Kopfzeile; die uebrigen Spalten ruecken um einen Buchstaben nach rechts.
const TRANSFER = '+49 30 23125 612';
const sheet = (header: string, ...rows: string[]): Uint8Array => {
  const sep = header.includes(',') && !header.includes(';') ? ',' : ';';
  return lines(`Durchstellnummer${sep}${header}`, ...rows.map((row) => `${TRANSFER}${sep}${row}`));
};

const issue = (row: number | null, column: string | null, reason: string) => ({
  sheet: 'restaurant.csv',
  row,
  column,
  reason,
});

const VALID_INPUT = {
  name: NAME,
  timezone: 'Europe/Berlin',
  business_day_cutoff: '04:00',
  transfer_phone: '+493023125612',
};

describe('planTenantImport', () => {
  it('names the sheet it reads', () => {
    expect(TENANT_SHEET).toBe('restaurant.csv');
  });

  it('reads name, time zone and cutoff from one data row', () => {
    expect(planTenantImport(sheet(HEADER, `${NAME};Europe/Berlin;04:00`))).toEqual({
      ok: true,
      input: VALID_INPUT,
    });
  });

  it('returns the checked values: trimmed name, time zone as the time zone database writes it', () => {
    expect(planTenantImport(sheet(HEADER, `  ${NAME}  ;europe/berlin;04:00`))).toEqual({
      ok: true,
      input: VALID_INPUT,
    });
  });

  it('accepts what spreadsheets write: BOM, comma, any column order, upper case, a note column', () => {
    const variants = [
      bytes(`${BOM}Durchstellnummer;${HEADER}\r\n${TRANSFER};${NAME};Europe/Berlin;04:00\r\n`),
      sheet('Name,Zeitzone,Tagesgrenze', `${NAME},Europe/Berlin,04:00`),
      sheet('Tagesgrenze;Name;Zeitzone', `04:00;${NAME};Europe/Berlin`),
      sheet('NAME;ZEITZONE;TAGESGRENZE', `${NAME};Europe/Berlin;04:00`),
      sheet(`${HEADER};Hinweis`, `${NAME};Europe/Berlin;04:00;erfundener Hinweis`),
      // Leerzeilen am Ende, wie Excel sie oft schreibt.
      bytes(`Durchstellnummer;${HEADER}\n${TRANSFER};${NAME};Europe/Berlin;04:00\n\n;;;\n`),
    ];
    for (const file of variants) {
      expect(planTenantImport(file)).toEqual({ ok: true, input: VALID_INPUT });
    }
  });

  it('ignores blanks around time zone and cutoff', () => {
    expect(planTenantImport(sheet(HEADER, `${NAME}; Europe/Berlin ; 04:00 `))).toEqual({
      ok: true,
      input: VALID_INPUT,
    });
  });

  it('accepts the template file of the repository as a spreadsheet opens it', () => {
    const template = readFileSync(
      fileURLToPath(
        new URL('../../../docs/vorlagen/speisekarte-import/restaurant.csv', import.meta.url),
      ),
    );
    // Mit BOM, sonst liest Excel die Umlaute falsch.
    expect([...template.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(planTenantImport(template).ok).toBe(true);
  });

  it('reports an empty file or one with blank lines only as a header that does not fit', () => {
    for (const file of [new Uint8Array(), bytes('\r\n\r\n')]) {
      expect(planTenantImport(file)).toEqual({
        ok: false,
        errors: [issue(1, null, 'header_mismatch')],
      });
    }
  });

  it('counts rows as the spreadsheet does when a blank line precedes the header', () => {
    expect(
      planTenantImport(
        bytes(`\nDurchstellnummer;${HEADER}\n${TRANSFER};${NAME};Mars/Olympus;04:00\n`),
      ),
    ).toEqual({
      ok: false,
      errors: [issue(3, 'Zeitzone', 'value_invalid')],
    });
  });

  it('reports a value without a header by its column letter, together with an invalid value', () => {
    expect(planTenantImport(sheet(HEADER, `${NAME};Europe/Berlin;04:00;verirrt`))).toEqual({
      ok: false,
      errors: [issue(2, 'E', 'header_mismatch')],
    });
    expect(planTenantImport(sheet(`${HEADER};`, `${NAME};Europe/Berlin;25:00;verirrt`))).toEqual({
      ok: false,
      errors: [issue(2, 'E', 'header_mismatch'), issue(2, 'Tagesgrenze', 'value_invalid')],
    });
  });

  it('reports a missing file for the whole sheet', () => {
    expect(planTenantImport(undefined)).toEqual({
      ok: false,
      errors: [issue(null, null, 'file_missing')],
    });
  });

  it('reports a file that is not UTF-8', () => {
    // „Name;Zeitzone" mit einem Umlaut in Windows-1252.
    const latin1 = new Uint8Array([0x4e, 0x61, 0x6d, 0xe4, 0x3b, 0x5a, 0x0a]);
    expect(planTenantImport(latin1)).toEqual({
      ok: false,
      errors: [issue(null, null, 'not_utf8')],
    });
  });

  it('reports an open quote at its row', () => {
    expect(planTenantImport(sheet(HEADER, `"${NAME};Europe/Berlin;04:00`))).toEqual({
      ok: false,
      errors: [issue(2, null, 'csv_malformed')],
    });
  });

  it('reports a missing column by its name', () => {
    expect(planTenantImport(sheet('Name;Zeitzone', `${NAME};Europe/Berlin`))).toEqual({
      ok: false,
      errors: [issue(1, 'Tagesgrenze', 'header_mismatch')],
    });
  });

  it('reports a doubled or unknown column by its letter, never by its header text', () => {
    expect(
      planTenantImport(sheet(`${HEADER};Name`, `${NAME};Europe/Berlin;04:00;${NAME}`)),
    ).toEqual({ ok: false, errors: [issue(1, 'E', 'header_mismatch')] });

    const unknown = planTenantImport(
      sheet(`${HEADER};Geheimspalte`, `${NAME};Europe/Berlin;04:00;x`),
    );
    expect(unknown).toEqual({ ok: false, errors: [issue(1, 'E', 'header_mismatch')] });
    expect(JSON.stringify(unknown)).not.toContain('Geheimspalte');
  });

  it('needs a data row', () => {
    const result = planTenantImport(sheet(HEADER));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => [e.sheet, e.column, e.reason])).toEqual([
      ['restaurant.csv', null, 'row_missing'],
    ]);
  });

  it('allows only one restaurant per file', () => {
    expect(
      planTenantImport(
        sheet(
          HEADER,
          `${NAME};Europe/Berlin;04:00`,
          'Testlokal Zwei (erfunden);Europe/Vienna;05:00',
        ),
      ),
    ).toEqual({ ok: false, errors: [issue(3, null, 'row_extra')] });
  });

  it('reports an empty name or one with a control character', () => {
    for (const name of [
      '',
      '   ',
      'Testlokal\u0007Probe (erfunden)',
      `Testlokal${ZERO_WIDTH_SPACE}Probe`,
    ]) {
      expect(planTenantImport(sheet(HEADER, `${name};Europe/Berlin;04:00`))).toEqual({
        ok: false,
        errors: [issue(2, 'Name', 'value_invalid')],
      });
    }
  });

  it('reports a time zone that is no area/location zone of the time zone database', () => {
    for (const zone of ['', 'Mars/Olympus', 'CET', 'US/Eastern', 'Etc/GMT-1', '+01:00']) {
      expect(planTenantImport(sheet(HEADER, `${NAME};${zone};04:00`))).toEqual({
        ok: false,
        errors: [issue(2, 'Zeitzone', 'value_invalid')],
      });
    }
  });

  it('reports a cutoff that is no time of day or falls into the changeover hour', () => {
    for (const cutoff of ['', '4:00', '25:00', '04-00', '02:30']) {
      expect(planTenantImport(sheet(HEADER, `${NAME};Europe/Berlin;${cutoff}`))).toEqual({
        ok: false,
        errors: [issue(2, 'Tagesgrenze', 'value_invalid')],
      });
    }
  });

  it('reports every invalid value at once, in column order of the format', () => {
    expect(planTenantImport(sheet('Tagesgrenze;Zeitzone;Name', '25:00;Mars/Olympus;'))).toEqual({
      ok: false,
      errors: [
        issue(2, 'Name', 'value_invalid'),
        issue(2, 'Zeitzone', 'value_invalid'),
        issue(2, 'Tagesgrenze', 'value_invalid'),
      ],
    });
  });

  it('never carries a cell value in a finding', () => {
    const secretName = 'Geheimlokal\u0007Erfunden';
    const results = [
      planTenantImport(sheet(HEADER, `${secretName};Mars/Olympus;27:61`)),
      planTenantImport(sheet(HEADER, `${NAME};Europe/Berlin;04:00`, `${secretName};x;y`)),
      planTenantImport(sheet(`${HEADER};Geheimkopf`, `${NAME};Europe/Berlin;04:00;x`)),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const text = JSON.stringify(result);
      for (const secret of ['Geheimlokal', 'Olympus', '27:61', 'Geheimkopf']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('every finding fits the issue schema', () => {
    const result = planTenantImport(sheet('Tagesgrenze;Zeitzone;Name', '25:00;Mars/Olympus;'));
    if (result.ok) throw new Error('expected findings');
    for (const finding of result.errors) {
      expect(TenantSheetIssueSchema.safeParse(finding).success).toBe(true);
    }
  });

  it('has an explanation for every reason, and only for those', () => {
    const reasons = [
      ...CsvReadErrorSchema.options,
      'file_missing',
      'header_mismatch',
      'row_missing',
      'row_extra',
      'value_invalid',
    ];
    for (const reason of reasons) {
      expect(
        TenantSheetIssueSchema.safeParse({
          sheet: 'restaurant.csv',
          row: null,
          column: null,
          reason,
        }).success,
        reason,
      ).toBe(true);
    }
    expect(Object.keys(TENANT_SHEET_ISSUE_TEXT).sort()).toEqual([...reasons].sort());
    for (const text of Object.values(TENANT_SHEET_ISSUE_TEXT)) {
      expect(text.trim()).not.toBe('');
    }
  });

  it('has no contact when there are no contact columns', () => {
    const result = planTenantImport(sheet(HEADER, `${NAME};Europe/Berlin;04:00`));
    if (!result.ok) throw new Error('expected a plan');
    expect(result.contact).toBeUndefined();
  });

  it('refuses a reason or a sheet outside the format', () => {
    expect(
      TenantSheetIssueSchema.safeParse({
        sheet: 'restaurant.csv',
        row: 2,
        column: 'Name',
        reason: 'name_invalid',
      }).success,
    ).toBe(false);
    expect(
      TenantSheetIssueSchema.safeParse({
        sheet: 'gerichte.csv',
        row: 2,
        column: 'Name',
        reason: 'value_invalid',
      }).success,
    ).toBe(false);
    expect(
      TenantSheetIssueSchema.safeParse({
        sheet: 'restaurant.csv',
        row: 1,
        column: 'Geheimspalte',
        reason: 'header_mismatch',
      }).success,
    ).toBe(false);
  });
});

// Adresse und Telefon des Restaurants (Bon-Fuss, ADR 0019): vier freiwillige Spalten, geprüft mit der Regel, mit der
// der Inhaber sie selbst setzt. Erfundene Werte; Rufnummer aus dem Testbereich.
describe('planTenantImport — address and phone', () => {
  const CONTACT_HEADER = `${HEADER};Straße und Hausnummer;PLZ;Ort;Telefon`;
  const STREET = 'Teststraße 1';
  const POSTAL = '99999';
  const CITY = 'Testhausen';
  const PHONE = '+49 30 23125 000';
  const CONTACT = { street_line: STREET, postal_code: POSTAL, city: CITY, phone: PHONE };
  const NO_CONTACT = { street_line: null, postal_code: null, city: null, phone: null };

  it('knows the four contact columns by name', () => {
    expect(TenantSheetColumnNameSchema.options).toEqual([
      'Name',
      'Zeitzone',
      'Tagesgrenze',
      'Straße und Hausnummer',
      'PLZ',
      'Ort',
      'Telefon',
      'Durchstellnummer',
    ]);
    for (const column of ['Straße und Hausnummer', 'PLZ', 'Ort', 'Telefon']) {
      expect(
        TenantSheetIssueSchema.safeParse({
          sheet: 'restaurant.csv',
          row: 2,
          column,
          reason: 'value_invalid',
        }).success,
        column,
      ).toBe(true);
    }
  });

  it('reads address and phone next to the identity of the restaurant', () => {
    expect(
      planTenantImport(
        sheet(CONTACT_HEADER, `${NAME};Europe/Berlin;04:00;${STREET};${POSTAL};${CITY};${PHONE}`),
      ),
    ).toStrictEqual({ ok: true, input: VALID_INPUT, contact: CONTACT });
  });

  it('finds the contact columns by name in any order and case, also with a note column', () => {
    const variants = [
      sheet(
        'telefon;ORT;plz;Tagesgrenze;straße und hausnummer;Name;Zeitzone',
        `${PHONE};${CITY};${POSTAL};04:00;${STREET};${NAME};Europe/Berlin`,
      ),
      sheet(
        `Hinweis;${CONTACT_HEADER}`,
        `erfundener Hinweis;${NAME};Europe/Berlin;04:00;${STREET};${POSTAL};${CITY};${PHONE}`,
      ),
      sheet(
        CONTACT_HEADER.replaceAll(';', ','),
        `${NAME},Europe/Berlin,04:00,${STREET},${POSTAL},${CITY},${PHONE}`,
      ),
    ];
    for (const file of variants) {
      expect(planTenantImport(file)).toStrictEqual({
        ok: true,
        input: VALID_INPUT,
        contact: CONTACT,
      });
    }
  });

  it('takes a missing contact column as not set', () => {
    expect(
      planTenantImport(sheet(`${HEADER};Telefon`, `${NAME};Europe/Berlin;04:00;${PHONE}`)),
    ).toStrictEqual({
      ok: true,
      input: VALID_INPUT,
      contact: { ...NO_CONTACT, phone: PHONE },
    });
    expect(
      planTenantImport(
        sheet(
          `${HEADER};Ort;Straße und Hausnummer`,
          `${NAME};Europe/Berlin;04:00;${CITY};${STREET}`,
        ),
      ),
    ).toStrictEqual({
      ok: true,
      input: VALID_INPUT,
      contact: { ...NO_CONTACT, street_line: STREET, city: CITY },
    });
  });

  it('takes an empty contact cell as not set, and no value at all as no contact', () => {
    expect(
      planTenantImport(sheet(CONTACT_HEADER, `${NAME};Europe/Berlin;04:00;${STREET};;  ;${PHONE}`)),
    ).toStrictEqual({
      ok: true,
      input: VALID_INPUT,
      contact: { ...NO_CONTACT, street_line: STREET, phone: PHONE },
    });

    for (const file of [
      sheet(CONTACT_HEADER, `${NAME};Europe/Berlin;04:00;;;;`),
      sheet(CONTACT_HEADER, `${NAME};Europe/Berlin;04:00;  ; ;  ; `),
      sheet(`${HEADER};PLZ`, `${NAME};Europe/Berlin;04:00;`),
    ]) {
      const result = planTenantImport(file);
      if (!result.ok) throw new Error('expected a plan');
      expect(result.input).toEqual(VALID_INPUT);
      expect(result.contact).toBeUndefined();
    }
  });

  it('trims blanks around address and phone', () => {
    expect(
      planTenantImport(
        sheet(
          CONTACT_HEADER,
          `${NAME};Europe/Berlin;04:00;  ${STREET} ; ${POSTAL}  ;  ${CITY};${PHONE}   `,
        ),
      ),
    ).toStrictEqual({ ok: true, input: VALID_INPUT, contact: CONTACT });
  });

  it('reports an invalid contact value by its column name', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['Telefon', `${STREET};${POSTAL};${CITY};+49 30 23125 ABC`],
      ['Telefon', `${STREET};${POSTAL};${CITY};nur Text`],
      ['Straße und Hausnummer', `Teststraße\u00071;${POSTAL};${CITY};${PHONE}`],
      ['Straße und Hausnummer', `Test${ZERO_WIDTH_SPACE}straße 1;${POSTAL};${CITY};${PHONE}`],
      ['PLZ', `${STREET};${'9'.repeat(21)};${CITY};${PHONE}`],
      ['Ort', `${STREET};${POSTAL};Test\u0007hausen;${PHONE}`],
    ];
    for (const [column, cells] of cases) {
      expect(
        planTenantImport(sheet(CONTACT_HEADER, `${NAME};Europe/Berlin;04:00;${cells}`)),
        column,
      ).toEqual({ ok: false, errors: [issue(2, column, 'value_invalid')] });
    }
  });

  it('reports every invalid value at once, identity first, then address and phone', () => {
    expect(
      planTenantImport(
        sheet(
          'Telefon;PLZ;Ort;Straße und Hausnummer;Tagesgrenze;Zeitzone;Name',
          `+49 30 23125 ABC;${'9'.repeat(21)};Test\u0007hausen;Teststraße\u00071;25:00;Mars/Olympus;`,
        ),
      ),
    ).toEqual({
      ok: false,
      errors: [
        issue(2, 'Name', 'value_invalid'),
        issue(2, 'Zeitzone', 'value_invalid'),
        issue(2, 'Tagesgrenze', 'value_invalid'),
        issue(2, 'Straße und Hausnummer', 'value_invalid'),
        issue(2, 'PLZ', 'value_invalid'),
        issue(2, 'Ort', 'value_invalid'),
        issue(2, 'Telefon', 'value_invalid'),
      ],
    });
  });

  it('reports an invalid phone also when the identity is valid', () => {
    expect(
      planTenantImport(sheet(`${HEADER};Telefon`, `${NAME};Europe/Berlin;04:00;Geheimnummer`)),
    ).toEqual({ ok: false, errors: [issue(2, 'Telefon', 'value_invalid')] });
  });

  it('reports a doubled contact column by its letter', () => {
    expect(
      planTenantImport(
        sheet(`${HEADER};PLZ;plz`, `${NAME};Europe/Berlin;04:00;${POSTAL};${POSTAL}`),
      ),
    ).toEqual({ ok: false, errors: [issue(1, 'F', 'header_mismatch')] });
  });

  it('never carries an address or phone value in a finding', () => {
    const results = [
      planTenantImport(
        sheet(
          CONTACT_HEADER,
          `${NAME};Europe/Berlin;04:00;Geheimgasse\u00077;${'8'.repeat(21)};Geheimort\u0007;+49 30 23125 GEHEIM`,
        ),
      ),
      planTenantImport(
        sheet(
          CONTACT_HEADER,
          `;Europe/Berlin;04:00;Geheimgasse 7;88888;Geheimort;+49 30 23125 001`,
        ),
      ),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      const text = JSON.stringify(result);
      for (const secret of ['Geheimgasse', '8888', 'Geheimort', 'GEHEIM', '23125']) {
        expect(text).not.toContain(secret);
      }
      if (result.ok) continue;
      for (const finding of result.errors) {
        expect(TenantSheetIssueSchema.safeParse(finding).success).toBe(true);
      }
    }
  });
});
