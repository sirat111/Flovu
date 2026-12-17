import { runAsTenant, type DbClient } from '@fluvo/db/testing';

// Schalter der KI-Annahme direkt als Eigentuemerin unter dem Tenant setzen: fuer Lesetests, die den Befehl nicht
// brauchen. Ohne Aufruf hat das Restaurant keine Zeile, das heisst „aus".
export async function seedAiIntake(
  migrator: DbClient,
  tenantId: string,
  enabled: boolean,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into voice_intake_settings (tenant_id, enabled) values ($1, $2)
       on conflict (tenant_id) do update set enabled = excluded.enabled`,
      [tenantId, enabled],
    );
  });
}

// Zeilen des Schalters eines Restaurants, gelesen als Eigentuemerin unter dessen Tenant.
export async function aiIntakeRows(
  migrator: DbClient,
  tenantId: string,
): Promise<ReadonlyArray<{ enabled: boolean }>> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ enabled: boolean }>(
      'select enabled from voice_intake_settings where tenant_id = $1',
      [tenantId],
    );
    return res.rows;
  });
}

export interface IntakeEventRow {
  readonly actor: string;
  readonly order_id: string | null;
  readonly payload: unknown;
}

// Die Umschalt-Ereignisse eines Restaurants in Reihenfolge.
export async function aiIntakeEvents(
  migrator: DbClient,
  tenantId: string,
): Promise<readonly IntakeEventRow[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<IntakeEventRow>(
      `select actor, order_id, payload from order_events
        where type = 'voice_intake.switched' order by occurred_at, id`,
    );
    return res.rows;
  });
}
