import { describe, expect, it } from 'vitest';
// Zugangs-Test (AP-017): `@fluvo/db` gibt `withTenant` als einzigen Weg zur Datenbank heraus
// (Skill fluvo-multi-tenant) und reicht **keinen rohen Pool / kein db-Handle** nach aussen.
// Unit-Test (kein Netz): er prueft nur die oeffentliche Oberflaeche des Pakets.
// Rot aus dem richtigen Grund, solange `@fluvo/db` nur den Platzhalter exportiert (Phase 3):
// der statische Import von `withTenant` schlaegt zur Ladezeit fehl.
import { withTenant } from '@fluvo/db';
import * as dbModule from '@fluvo/db';

describe('@fluvo/db public surface', () => {
  it('exports withTenant as the single entry to the database', () => {
    expect(typeof withTenant).toBe('function');
  });

  it('does not export a raw pool or db handle', () => {
    const surface = dbModule as Record<string, unknown>;
    expect(surface['pool']).toBeUndefined();
    expect(surface['db']).toBeUndefined();
    expect(surface['Pool']).toBeUndefined();
  });
});
