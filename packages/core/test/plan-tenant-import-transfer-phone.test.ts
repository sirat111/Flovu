import { describe, expect, it } from 'vitest';
import { planTenantImport } from '@fluvo/core';
import { TENANT_SHEET_ISSUE_TEXT, TENANT_SHEET_REQUIRED_COLUMNS } from '@fluvo/schemas';

// `pnpm onboard` richtet ein Restaurant nur mit der zweiten Nummer zum Durchstellen ein (Nachtrag ADR 0013). Sie steht
// in `restaurant.csv` in der Pflichtspalte `Durchstellnummer`, so wie Name und Telefon: Der Kunden-Ordner kommt per
// stdin auf den Server, die Nummer steht so in keiner Befehlszeile. Gleich dem Telefon des Restaurants ist sie kein
// Ausweg. Meldungen nennen Spalte und Grund, nie die Nummer. Erfundene Rufnummern aus dem Bereich +49 30 23125 xxx.

const NAME = 'Testlokal Durchstellen (erfunden)';
const NUMBER = '+49 30 23125 611';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const sheet = (...lines: string[]): Uint8Array => bytes(`${lines.join('\r\n')}\r\n`);

const issue = (column: string, reason: string, row = 2) => ({
  sheet: 'restaurant.csv',
  row,
  column,
  reason,
});

describe('planTenantImport with the transfer phone', () => {
  it('explains in the message which numbers are allowed', () => {
    const text = TENANT_SHEET_ISSUE_TEXT.value_invalid;
    expect(text).toContain('wählbare');
    expect(text).toContain('nur deutsche Mobil- oder Festnetznummer, keine Sondernummer');
  });

  it('counts the column among the required ones', () => {
    expect(TENANT_SHEET_REQUIRED_COLUMNS).toContain('Durchstellnummer');
  });

  it('hands the number to the input of the new restaurant', () => {
    const plan = planTenantImport(
      sheet('Name;Zeitzone;Tagesgrenze;Durchstellnummer', `${NAME};Europe/Berlin;04:00;${NUMBER}`),
    );
    expect(plan).toMatchObject({ ok: true, input: { transfer_phone: '+493023125611' } });
  });

  it('refuses a sheet without the column', () => {
    expect(
      planTenantImport(sheet('Name;Zeitzone;Tagesgrenze', `${NAME};Europe/Berlin;04:00`)),
    ).toEqual({
      ok: false,
      errors: [issue('Durchstellnummer', 'header_mismatch', 1)],
    });
  });

  it.each([
    ['an empty cell', ''],
    ['nonsense', 'Ruf mich an'],
    ['too short', '+49 30'],
    ['a premium rate number', '0900 23125 611'],
  ])('refuses %s and names only the column', (_label, value) => {
    const plan = planTenantImport(
      sheet('Name;Zeitzone;Tagesgrenze;Durchstellnummer', `${NAME};Europe/Berlin;04:00;${value}`),
    );
    expect(plan).toEqual({ ok: false, errors: [issue('Durchstellnummer', 'value_invalid')] });
  });

  it.each([
    ['the same text', NUMBER],
    ['the national form', '030 23125 611'],
  ])('refuses the phone of the restaurant written as %s', (_label, phone) => {
    const plan = planTenantImport(
      sheet(
        'Name;Zeitzone;Tagesgrenze;Telefon;Durchstellnummer',
        `${NAME};Europe/Berlin;04:00;${phone};${NUMBER}`,
      ),
    );
    expect(plan).toEqual({ ok: false, errors: [issue('Durchstellnummer', 'value_invalid')] });
    expect(JSON.stringify(plan)).not.toContain('23125');
  });

  it('accepts a phone of the restaurant that differs from the number', () => {
    const plan = planTenantImport(
      sheet(
        'Name;Zeitzone;Tagesgrenze;Telefon;Durchstellnummer',
        `${NAME};Europe/Berlin;04:00;+49 30 23125 610;${NUMBER}`,
      ),
    );
    expect(plan).toMatchObject({ ok: true, contact: { phone: '+49 30 23125 610' } });
  });
});
