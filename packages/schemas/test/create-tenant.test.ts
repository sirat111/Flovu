import { describe, expect, it } from 'vitest';
import {
  CreateTenantInputSchema,
  OrderEventTypeSchema,
  OwnerLogEventTypeSchema,
  TenantCreatedPayloadSchema,
} from '@fluvo/schemas';

// Das Anlegen eines Restaurants steht im unveraenderlichen Ereignis-Log, personenfrei: Zeitzone und
// Tagesgrenze, nie der Name (er landet spaeter auf Bons, ist aber Stammdatum, kein Protokollinhalt).
describe('tenant.created event', () => {
  it('is a known event type that stays out of the owner log', () => {
    expect(OrderEventTypeSchema.safeParse('tenant.created').success).toBe(true);
    expect(OwnerLogEventTypeSchema.safeParse('tenant.created').success).toBe(false);
  });

  it('carries exactly time zone and cutoff, and nothing else', () => {
    expect(
      TenantCreatedPayloadSchema.safeParse({
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
      }).success,
    ).toBe(true);
    expect(
      TenantCreatedPayloadSchema.safeParse({
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        name: 'Testlokal (erfunden)',
      }).success,
    ).toBe(false);
    expect(TenantCreatedPayloadSchema.safeParse({ timezone: 'Europe/Berlin' }).success).toBe(false);
  });
});

// Eingabe zum Anlegen eines leeren Restaurants durch den Betreiber (ADR 0026 Teilentscheidung 6-A).
// Erfundene, erkennbar unechte Namen.

const VALID = {
  name: 'Testlokal Beispiel (erfunden)',
  timezone: 'Europe/Berlin',
  business_day_cutoff: '04:00',
  transfer_phone: '+49 30 23125 922',
} as const;

describe('CreateTenantInputSchema', () => {
  it('accepts name, IANA time zone and business day cutoff', () => {
    const result = CreateTenantInputSchema.safeParse(VALID);
    expect(result.success).toBe(true);
  });

  it('trims the name', () => {
    const result = CreateTenantInputSchema.parse({ ...VALID, name: '  Testlokal (erfunden)  ' });
    expect(result.name).toBe('Testlokal (erfunden)');
  });

  it('rejects an empty name and a name of only spaces', () => {
    expect(CreateTenantInputSchema.safeParse({ ...VALID, name: '' }).success).toBe(false);
    expect(CreateTenantInputSchema.safeParse({ ...VALID, name: '   ' }).success).toBe(false);
  });

  it('rejects a name longer than 120 characters and accepts exactly 120', () => {
    expect(CreateTenantInputSchema.safeParse({ ...VALID, name: 'x'.repeat(121) }).success).toBe(
      false,
    );
    expect(CreateTenantInputSchema.safeParse({ ...VALID, name: 'x'.repeat(120) }).success).toBe(
      true,
    );
  });

  it('rejects an unknown time zone', () => {
    expect(CreateTenantInputSchema.safeParse({ ...VALID, timezone: 'Mars/Olympus' }).success).toBe(
      false,
    );
  });

  // Nur die Form Gebiet/Ort: Kuerzel, feste Versaetze und Aliasse wuerden still in eine andere Zone
  // uebersetzt (`CET` → `Europe/Brussels`, `US/Eastern` → `America/New_York`) oder kennen keine Sommerzeit.
  it('rejects abbreviations, fixed offsets and aliases instead of translating them', () => {
    for (const timezone of ['CET', 'EST', 'UTC', 'GMT', 'Etc/GMT-1', 'etc/utc', 'US/Eastern']) {
      expect(CreateTenantInputSchema.safeParse({ ...VALID, timezone }).success, timezone).toBe(
        false,
      );
    }
  });

  it('accepts area/location zones, also with more than one level', () => {
    for (const timezone of [
      'Europe/Berlin',
      'Europe/Zurich',
      'Europe/Vaduz',
      'America/Argentina/Salta',
    ]) {
      expect(CreateTenantInputSchema.parse({ ...VALID, timezone }).timezone).toBe(timezone);
    }
  });

  // Ein fester Versatz kennt keine Sommerzeit.
  it('rejects a bare UTC offset instead of a zone name', () => {
    expect(CreateTenantInputSchema.safeParse({ ...VALID, timezone: '+01:00' }).success).toBe(false);
    expect(CreateTenantInputSchema.safeParse({ ...VALID, timezone: '-05:00' }).success).toBe(false);
  });

  it('stores the time zone in its canonical spelling', () => {
    expect(CreateTenantInputSchema.parse({ ...VALID, timezone: 'europe/berlin' }).timezone).toBe(
      'Europe/Berlin',
    );
    expect(CreateTenantInputSchema.parse({ ...VALID, timezone: 'EUROPE/VIENNA' }).timezone).toBe(
      'Europe/Vienna',
    );
  });

  // Der Name landet spaeter auf Bons: eine Steuersequenz wuerde dort den Drucker steuern.
  it('rejects control and format characters in the name', () => {
    for (const name of [
      'Testlokal \u001b[2J (erfunden)',
      'Testlokal\nzweite Zeile (erfunden)',
      'Testlokal\u200b(erfunden)',
      'Testlokal \u202e(erfunden)',
    ]) {
      expect(
        CreateTenantInputSchema.safeParse({ ...VALID, name }).success,
        JSON.stringify(name),
      ).toBe(false);
    }
  });

  it('rejects a cutoff that is not a time of day', () => {
    expect(
      CreateTenantInputSchema.safeParse({ ...VALID, business_day_cutoff: '25:00' }).success,
    ).toBe(false);
    expect(CreateTenantInputSchema.safeParse({ ...VALID, business_day_cutoff: '4' }).success).toBe(
      false,
    );
  });

  it('rejects an additional field', () => {
    expect(
      CreateTenantInputSchema.safeParse({ ...VALID, id: '11111111-1111-4111-8111-111111111111' })
        .success,
    ).toBe(false);
  });

  // In Europe/Berlin, Vienna und Zurich fehlt 02:00–02:59 beim Wechsel auf Sommerzeit und kommt beim
  // Wechsel zurück doppelt vor — eine Tagesgrenze dort wäre an zwei Tagen im Jahr nicht eindeutig.
  it('rejects a cutoff in the hour the clocks change, and accepts the hours around it', () => {
    for (const cutoff of ['02:00', '02:30', '02:59']) {
      expect(
        CreateTenantInputSchema.safeParse({ ...VALID, business_day_cutoff: cutoff }).success,
        cutoff,
      ).toBe(false);
    }
    for (const cutoff of ['01:59', '03:00', '00:00']) {
      expect(
        CreateTenantInputSchema.safeParse({ ...VALID, business_day_cutoff: cutoff }).success,
        cutoff,
      ).toBe(true);
    }
  });

  it('requires all three fields', () => {
    expect(CreateTenantInputSchema.safeParse({ name: VALID.name }).success).toBe(false);
  });

  // Testmarke (ADR 0069, ADR 0070 Punkt 6): wahlweise; fehlt sie, entsteht ein echtes Restaurant.
  it('takes the test mark as a boolean and leaves it out when not given', () => {
    expect(CreateTenantInputSchema.parse({ ...VALID, is_test: true }).is_test).toBe(true);
    expect(CreateTenantInputSchema.parse({ ...VALID, is_test: false }).is_test).toBe(false);
    expect(CreateTenantInputSchema.parse(VALID)).not.toHaveProperty('is_test');
  });

  it('rejects a test mark that is not a boolean', () => {
    for (const is_test of ['true', 1, null]) {
      expect(
        CreateTenantInputSchema.safeParse({ ...VALID, is_test }).success,
        JSON.stringify(is_test),
      ).toBe(false);
    }
  });
});
