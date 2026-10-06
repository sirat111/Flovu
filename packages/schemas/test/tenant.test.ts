import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das Tenant-Schema (AP-017). Grenzschutz fuer die Stammdaten eines
// Restaurants: id (UUID), name (nicht leer), timezone (IANA), created_at (UTC-ISO).
// Rot aus dem richtigen Grund, solange `@fluvo/schemas` kein `TenantSchema` exportiert
// (Produktionscode ist Phase 3). Der Import schlaegt dann zur Ladezeit mit klarer Meldung fehl.
import { TenantSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte Testdaten (keine Personendaten).
const TENANT_A_ID = '11111111-1111-4111-8111-111111111111';

describe('TenantSchema', () => {
  it('accepts a valid tenant (id, name, timezone, created_at)', () => {
    const result = TenantSchema.safeParse({
      id: TENANT_A_ID,
      name: 'Test-Pizzeria Nord',
      timezone: 'Europe/Berlin',
      created_at: '2026-10-06T10:00:00.000Z',
    });
    expect(result.success).toBe(true);
  });

  it('rejects a tenant without a name', () => {
    const result = TenantSchema.safeParse({
      id: TENANT_A_ID,
      name: '',
      timezone: 'Europe/Berlin',
      created_at: '2026-10-06T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });

  it('rejects a tenant whose id is not a UUID', () => {
    const result = TenantSchema.safeParse({
      id: 'not-a-uuid',
      name: 'Test-Pizzeria Nord',
      timezone: 'Europe/Berlin',
      created_at: '2026-10-06T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    const result = TenantSchema.safeParse({
      id: TENANT_A_ID,
      name: 'Test-Pizzeria Nord',
      timezone: 'Europe/Berlin',
      created_at: '2026-10-06T10:00:00.000Z',
      bogus: 'nope',
    });
    expect(result.success).toBe(false);
  });

  it('rejects an invalid IANA timezone', () => {
    const result = TenantSchema.safeParse({
      id: TENANT_A_ID,
      name: 'Test-Pizzeria Nord',
      timezone: 'Mars/Phobos',
      created_at: '2026-10-06T10:00:00.000Z',
    });
    expect(result.success).toBe(false);
  });
});
