import { describe, expect, it } from 'vitest';
import { MaintenanceSetupError, openMaintenanceConnection } from '@fluvo/db/maintenance';

// Die Wartungsverbindung gegen die echte Datenbank: ein falsches Passwort meldet sich mit festem Text und
// dem SQLSTATE, damit der Betreiber den Grund erkennt — ohne Rolle, Host oder Passwort im Text.

const WRONG = 'falsches-passwort-erfunden';

describe('openMaintenanceConnection', () => {
  it('connects as the migrator and closes again', async () => {
    const connection = await openMaintenanceConnection(process.env);
    await connection.client.query('select 1');
    await connection.close();
  });

  it('names the SQLSTATE of a refused login, never role, host or password', async () => {
    let caught: unknown;
    try {
      const connection = await openMaintenanceConnection({
        ...process.env,
        FLUVO_MIGRATOR_PASSWORD: WRONG,
      });
      await connection.close();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MaintenanceSetupError);
    const message = caught instanceof Error ? caught.message : '';
    expect(message).toBe('Datenbank nicht erreichbar (28P01)');
    expect(message).not.toContain(WRONG);
  });
});
