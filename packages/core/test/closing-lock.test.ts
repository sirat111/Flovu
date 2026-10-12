import { describe, expect, it } from 'vitest';
// AP-024, Plan B5 (reine Regel): `closingLockKey(tenantId, businessDate)` leitet den Schluessel fuer den
// transaktionsgebundenen Advisory-Lock je (Tenant, Geschaeftstag) ab (ADR 0023 Punkt 6). Die Ableitung
// muss DETERMINISTISCH (gleiche Eingabe → gleicher Schluessel) und KOLLISIONSFREI je Tenant+Tag sein
// (anderer Tenant ODER anderer Tag → anderer Schluessel). Das Verhalten (nicht die Umsetzung) wird
// geprueft — der Schluessel ist ein String (geht in `hashtextextended`).
//
// ROT AUS DEM RICHTIGEN GRUND: `@fluvo/core` hat die Funktion in Phase 2 nur als Stub (wirft).
import { closingLockKey } from '@fluvo/core';

const TENANT_A = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const TENANT_B = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';

describe('closingLockKey — deterministic and collision-free per tenant+day', () => {
  it('is deterministic: same tenant + same day -> same key', () => {
    expect(closingLockKey(TENANT_A, '2026-10-08')).toBe(closingLockKey(TENANT_A, '2026-10-08'));
  });

  it('differs for a different business date (same tenant)', () => {
    expect(closingLockKey(TENANT_A, '2026-10-08')).not.toBe(closingLockKey(TENANT_A, '2026-10-09'));
  });

  it('differs for a different tenant (same day)', () => {
    expect(closingLockKey(TENANT_A, '2026-10-08')).not.toBe(closingLockKey(TENANT_B, '2026-10-08'));
  });
});
