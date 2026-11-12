// Gemeinsamer Transaktionsrahmen der Wartungsbefehle auf einer einzelnen Migrator-Verbindung.

// Nur das, was die Wartung von der Verbindung braucht — ein `pg.Client` erfuellt es; Tests koennen die
// Verbindung am Rand ersetzen, ohne eine Datenbank.
//
// Immer EINE einzelne Verbindung, nie ein Pool: Ein Pool gaebe `begin`, die Befehle und `commit` womoeglich
// an verschiedene Verbindungen weiter — die Transaktion und `set_config(..., true)` gaelten dann nicht.
// Der Typ kann das nicht erzwingen (ein Pool hat auch `query`); `openMaintenanceConnection` liefert
// deshalb nur einen einzelnen Client.
export interface MaintenanceClient {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

export async function inMaintenanceTransaction<T>(
  client: MaintenanceClient,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('begin');
  try {
    const result = await fn();
    await client.query('commit');
    return result;
  } catch (error) {
    // Der Ursprungsfehler ist die eigentliche Ursache und wird immer weitergeworfen. Scheitert auch
    // das Rollback (z. B. Verbindung weg), haengt es als `cause` daran, statt ihn zu ueberdecken —
    // die Datenbank verwirft die offene Transaktion dann ohnehin mit der Verbindung.
    try {
      await client.query('rollback');
    } catch (rollbackError) {
      if (error instanceof Error && error.cause === undefined) {
        error.cause = rollbackError;
      }
    }
    throw error;
  }
}
