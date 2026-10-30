import { pingDatabase } from '@fluvo/db';
import { describe, expect, it } from 'vitest';

// Mini-Abfrage der Erreichbarkeitsprüfung (`GET /api/health`, ADR 0013): läuft mit der Laufzeitrolle
// `fluvo_app` ohne Tenant-Kontext und liest keine Tabelle — sie beweist nur, dass die Datenbank antwortet.
// Ohne Rückgabewert: nach außen gibt es nichts als „geht“ oder einen Fehler.

describe('pingDatabase', () => {
  it('antwortet ohne Tenant-Kontext und ohne Ergebnis', async () => {
    await expect(pingDatabase()).resolves.toBeUndefined();
  });
});
