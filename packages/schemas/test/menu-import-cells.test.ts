import { describe, expect, it } from 'vitest';
import {
  ALLERGEN_LABELS_DE,
  AllergenSchema,
  IMPORT_ISSUE_TEXT,
  ImportHintSchema,
  ImportIssueReasonSchema,
  ImportIssueSchema,
  parseImportAllergens,
  parseImportCents,
  parseImportTaxRate,
} from '@fluvo/schemas';

// Zellregeln des Speisekarten-Imports. Betraege werden ueber den Text in Cent umgerechnet, nie ueber Gleitkomma: 1,15 €
// waere als Gleitkommazahl mal 100 nicht 115.

describe('parseImportCents', () => {
  it.each([
    ['12,50', 1250],
    ['12.5', 1250],
    ['12,50 €', 1250],
    ['12,50 €', 1250],
    ['€ 12,50', 1250],
    [' 7 ', 700],
    ['0', 0],
    ['0,29', 29],
    ['1,15', 115],
    ['9,9', 990],
  ])('reads %j as %i cents', (text, cents) => {
    expect(parseImportCents(text)).toEqual({ kind: 'cents', cents });
  });

  it.each(['12,505', '-1,00', '-0', 'zwölf', '1.250,00', '12,', ',50', '12 50', '1e3', '12,50 $'])(
    'rejects %j',
    (text) => {
      expect(parseImportCents(text)).toEqual({ kind: 'invalid' });
    },
  );

  it('treats an empty cell as empty, not as zero', () => {
    expect(parseImportCents('')).toEqual({ kind: 'empty' });
    expect(parseImportCents('  ')).toEqual({ kind: 'empty' });
  });
});

describe('parseImportTaxRate', () => {
  it.each(['7 %', '7%', 'reduziert', 'Reduziert', 'reduziert (7 %)', 'reduziert (7%)', ' 7 % '])(
    'reads %j as reduced',
    (text) => {
      expect(parseImportTaxRate(text)).toBe('reduced');
    },
  );

  it.each(['19 %', '19%', 'Standard', 'standard', 'Standard (19 %)', 'standard (19%)'])(
    'reads %j as standard',
    (text) => {
      expect(parseImportTaxRate(text)).toBe('standard');
    },
  );

  it.each(['', '16 %', '7', 'ermäßigt', 'voll', '7 % oder 19 %'])(
    'has no default for %j',
    (text) => {
      expect(parseImportTaxRate(text)).toBeNull();
    },
  );
});

describe('parseImportAllergens', () => {
  it('reads the short names regardless of case', () => {
    expect(parseImportAllergens('Gluten, milch, SESAM')).toEqual({
      ok: true,
      allergens: ['gluten', 'milk', 'sesame'],
    });
  });

  it('reads every official German name', () => {
    const all = AllergenSchema.options.map((id) => ALLERGEN_LABELS_DE[id]).join(', ');
    expect(parseImportAllergens(all)).toEqual({ ok: true, allergens: AllergenSchema.options });
  });

  it('reads every short name', () => {
    const short =
      'Gluten, Krebstiere, Eier, Fisch, Erdnüsse, Soja, Milch, Schalenfrüchte, Sellerie, Senf, Sesam, Sulfite, ' +
      'Lupinen, Weichtiere';
    expect(parseImportAllergens(short)).toEqual({ ok: true, allergens: AllergenSchema.options });
  });

  // Eine leere Zelle kann vergessen sein; „keine Allergene" muss ausdrücklich dastehen.
  it('treats an empty cell as missing, not as no allergens', () => {
    expect(parseImportAllergens('')).toEqual({ ok: false, reason: 'allergen_missing' });
    expect(parseImportAllergens(' ')).toEqual({ ok: false, reason: 'allergen_missing' });
  });

  it('reads „keine" as no allergens, regardless of case', () => {
    expect(parseImportAllergens('keine')).toEqual({ ok: true, allergens: [] });
    expect(parseImportAllergens(' Keine ')).toEqual({ ok: true, allergens: [] });
    expect(parseImportAllergens('-')).toEqual({ ok: false, reason: 'allergen_unknown' });
    expect(parseImportAllergens('keine, Gluten')).toEqual({
      ok: false,
      reason: 'allergen_unknown',
    });
  });

  it('rejects an unknown name', () => {
    expect(parseImportAllergens('Gluten, Nüsse')).toEqual({
      ok: false,
      reason: 'allergen_unknown',
    });
  });

  it('rejects the same allergen twice, also under two names', () => {
    expect(parseImportAllergens('Gluten, gluten')).toEqual({
      ok: false,
      reason: 'allergen_duplicate',
    });
    expect(parseImportAllergens('Sesam, Sesamsamen')).toEqual({
      ok: false,
      reason: 'allergen_duplicate',
    });
  });
});

describe('import issues', () => {
  it('knows only reasons from the fixed list', () => {
    expect(ImportIssueReasonSchema.safeParse('price_invalid').success).toBe(true);
    expect(ImportIssueReasonSchema.safeParse('Preis kaputt').success).toBe(false);
    expect(
      ImportIssueSchema.safeParse({
        sheet: 'gerichte.csv',
        row: 3,
        column: 'Preis Größe 1',
        reason: 'description_ignored',
      }).success,
    ).toBe(false);
  });

  it('keeps hints apart from errors', () => {
    expect(
      ImportHintSchema.safeParse({
        sheet: 'gerichte.csv',
        row: 3,
        column: 'Beschreibung',
        reason: 'description_ignored',
      }).success,
    ).toBe(true);
    expect(
      ImportHintSchema.safeParse({
        sheet: 'gerichte.csv',
        row: 3,
        column: 'Preis Größe 1',
        reason: 'price_invalid',
      }).success,
    ).toBe(false);
  });

  it('names a column only by its fixed header or its Excel letter', () => {
    const issue = (column: string) =>
      ImportIssueSchema.safeParse({
        sheet: 'gerichte.csv',
        row: 1,
        column,
        reason: 'header_mismatch',
      }).success;
    expect(issue('Steuersatz')).toBe(true);
    expect(issue('Q')).toBe(true);
    expect(issue('Meine Spalte')).toBe(false);
  });

  it('tells how to save a file as UTF-8 in Excel', () => {
    expect(IMPORT_ISSUE_TEXT.not_utf8).toContain('CSV UTF-8');
  });
});

describe('parseImportAllergens: Trennzeichen', () => {
  it.each([',', ' , ', ',,'])('treats %j as missing, not as no allergens', (text) => {
    expect(parseImportAllergens(text)).toEqual({ ok: false, reason: 'allergen_missing' });
  });

  it.each(['Milch,,Eier', 'Gluten,', ', Gluten'])('rejects an empty piece in %j', (text) => {
    expect(parseImportAllergens(text)).toEqual({ ok: false, reason: 'allergen_unknown' });
  });
});
