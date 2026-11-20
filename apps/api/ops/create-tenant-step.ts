import type { Clock, IdSource, RandomBytes } from '@fluvo/core';
import {
  safeFailureSummary,
  type CreateTenantResult,
  type MaintenanceClient,
  type MaintenanceConnection,
} from '@fluvo/db/maintenance';
import type { CreateTenantInput } from '@fluvo/schemas';

// Der eine Schritt „Restaurant anlegen" der Betreiber-Skripte (ADR 0026 Teilentscheidung 6-A). Wichtigste Regel:
// Ist das Restaurant angelegt, steht seine Tenant-ID auf stdout, bevor irgendetwas anderes scheitern kann — sonst
// legte ein zweiter Lauf unerkennbar ein Doppel an. Der Name des Restaurants geht nie in eine Meldung.

type Env = Readonly<Record<string, string | undefined>>;
export type OpsDeps = Clock & IdSource & RandomBytes;

export interface OpsIo {
  out(text: string): void;
  err(text: string): void;
}

export interface CreateTenantStepPorts {
  openConnection(env: Env): Promise<MaintenanceConnection>;
  createTenant(
    client: MaintenanceClient,
    tenantId: string,
    input: CreateTenantInput,
    deps: OpsDeps,
  ): Promise<CreateTenantResult>;
  // Hat der Datenbank-Server abgelehnt (dann ist sicher nichts angelegt)?
  isDatabaseRejection(error: unknown): boolean;
}

export type CreateTenantStepResult =
  | { readonly ok: true; readonly tenantId: string }
  // Die Meldung steht schon auf stderr. `unclear`: Ob es das Restaurant unter `tenantId` gibt, ist offen.
  | { readonly ok: false; readonly unclear: boolean; readonly tenantId: string };

// Ein Fehler beim Schliessen verdeckt nie das Ergebnis; er wird danach eigens gemeldet.
async function closeReporting(connection: MaintenanceConnection, io: OpsIo): Promise<void> {
  try {
    await connection.close();
  } catch (error) {
    io.err(`Hinweis: Verbindung nicht sauber geschlossen (${safeFailureSummary(error)}).`);
  }
}

// `mayCreate` läuft auf derselben Wartungsverbindung unmittelbar vor dem Anlegen; `false` heißt: nichts anlegen, die
// Meldung steht dann schon auf stderr. Ein Wurf darin gilt ebenso als „nichts angelegt".
export async function createTenantOnce(
  ports: CreateTenantStepPorts,
  env: Env,
  input: CreateTenantInput,
  deps: OpsDeps,
  io: OpsIo,
  mayCreate: (client: MaintenanceClient) => Promise<boolean> = async () => true,
): Promise<CreateTenantStepResult> {
  // Vor der Transaktion vergeben, damit sie bei unklarem Ausgang genannt werden kann.
  const tenantId = deps.newId();

  let connection: MaintenanceConnection;
  try {
    connection = await ports.openConnection(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return { ok: false, unclear: false, tenantId };
  }

  let allowed: boolean;
  try {
    allowed = await mayCreate(connection.client);
  } catch (error) {
    io.err(`Abbruch, nichts angelegt: ${safeFailureSummary(error)}`);
    allowed = false;
  }
  if (!allowed) {
    await closeReporting(connection, io);
    return { ok: false, unclear: false, tenantId };
  }

  let created: CreateTenantResult | undefined;
  let createFailure: unknown;
  try {
    created = await ports.createTenant(connection.client, tenantId, input, deps);
  } catch (error) {
    createFailure = error;
  }
  // Die id steht auf stdout, bevor irgendetwas anderes (auch das Schliessen) scheitern kann.
  if (created?.ok === true) io.out(`Tenant-ID        ${created.tenantId}`);

  await closeReporting(connection, io);

  if (created === undefined) {
    const unclear = !ports.isDatabaseRejection(createFailure);
    if (!unclear) {
      io.err(`Restaurant nicht angelegt (${safeFailureSummary(createFailure)}).`);
    } else {
      io.err(
        `Ausgang unklar (${safeFailureSummary(createFailure)}) – Tenant-ID ${tenantId} prüfen, Befehl nicht wiederholen.`,
      );
    }
    return { ok: false, unclear, tenantId };
  }
  if (!created.ok) {
    io.err(`Restaurant nicht angelegt (${created.error}).`);
    return { ok: false, unclear: false, tenantId };
  }
  return { ok: true, tenantId: created.tenantId };
}
