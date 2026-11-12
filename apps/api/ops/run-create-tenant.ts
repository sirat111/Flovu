import type { Clock, IdSource, RandomBytes } from '@fluvo/core';
import {
  safeFailureSummary,
  type CreateTenantResult,
  type MaintenanceClient,
  type MaintenanceConnection,
} from '@fluvo/db/maintenance';
import type {
  CreateInvitationInput,
  CreateInvitationResult,
  CreateTenantInput,
} from '@fluvo/schemas';
import { invitationLink } from '../src/invitation-link.js';
import { CREATE_TENANT_USAGE, parseCreateTenantArgs } from './create-tenant-args.js';

// Ablauf von `pnpm tenant:create` (ADR 0026 Teilentscheidung 6-A), ohne Prozess-Seiteneffekte: Datenbank,
// Kern-Befehle und Ausgabe kommen als Ports herein. Wichtigste Regel: Ist das Restaurant angelegt, steht
// seine Tenant-ID auf stdout, bevor irgendetwas anderes scheitern kann — sonst legte ein zweiter Lauf
// unerkennbar ein Doppel an. Der Name des Restaurants und der Link gehen nie in eine Meldung.

type Env = Readonly<Record<string, string | undefined>>;
type Deps = Clock & IdSource & RandomBytes;

export interface CreateTenantPorts {
  // Prueft die Umgebung der Laufzeitrolle, ueber die die Einladung entsteht. Nur der Text eines
  // `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so auf, bevor es das Restaurant gibt.
  pingRuntime(): Promise<void>;
  openConnection(env: Env): Promise<MaintenanceConnection>;
  createTenant(
    client: MaintenanceClient,
    tenantId: string,
    input: CreateTenantInput,
    deps: Deps,
  ): Promise<CreateTenantResult>;
  createInvitation(input: CreateInvitationInput, deps: Deps): Promise<CreateInvitationResult>;
  // Hat der Datenbank-Server abgelehnt (dann ist sicher nichts angelegt)?
  isDatabaseRejection(error: unknown): boolean;
}

export interface CreateTenantIo {
  out(text: string): void;
  err(text: string): void;
}

// Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und schriebe die Einladung womoeglich in
// eine andere Datenbank als die, in der der Migrator das Restaurant angelegt hat.
function isTestEnvironment(env: Env): boolean {
  return (env['VITEST'] ?? '') !== '' || env['NODE_ENV'] === 'test';
}

function catchUp(reason: string): string {
  return `Restaurant angelegt, Einladung fehlgeschlagen (${reason}) – über POST /invitations mit Betreiber-Schlüssel nachholen; die Tenant-ID steht oben.`;
}

export async function runCreateTenant(
  argv: readonly string[],
  env: Env,
  ports: CreateTenantPorts,
  deps: Deps,
  io: CreateTenantIo,
): Promise<number> {
  const args = parseCreateTenantArgs(argv, { PGHOST: env['PGHOST'] });
  if (!args.ok) {
    if (args.error === 'remote_host') {
      io.err(
        'Abbruch: Das Skript arbeitet nur gegen eine Datenbank auf diesem Rechner (PGHOST lokal).',
      );
      return 1;
    }
    if (args.error === 'invalid_input') {
      io.err(`Ungueltige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
    }
    io.err(CREATE_TENANT_USAGE);
    return 2;
  }

  // Alles, was die Einladung verhindern koennte, vor dem Anlegen pruefen.
  if (args.invite) {
    if (isTestEnvironment(env)) {
      io.err(
        'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — die Einladung liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
      );
      return 1;
    }
    try {
      ports.assertRuntimeEnv(env);
    } catch (error) {
      io.err(`Abbruch vor dem Anlegen: ${safeFailureSummary(error)}`);
      return 1;
    }
    try {
      await ports.pingRuntime();
    } catch (error) {
      io.err(
        `Abbruch vor dem Anlegen: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`,
      );
      return 1;
    }
  }

  // Vor der Transaktion vergeben, damit sie bei unklarem Ausgang genannt werden kann.
  const tenantId = deps.newId();

  let connection: MaintenanceConnection;
  try {
    connection = await ports.openConnection(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return 1;
  }

  let created: CreateTenantResult | undefined;
  let createFailure: unknown;
  try {
    created = await ports.createTenant(connection.client, tenantId, args.input, deps);
  } catch (error) {
    createFailure = error;
  }
  // Die id steht auf stdout, bevor irgendetwas anderes (auch das Schliessen) scheitern kann.
  if (created?.ok === true) io.out(`Tenant-ID        ${created.tenantId}`);

  // Ein Fehler beim Schliessen verdeckt nie das Ergebnis; er wird danach eigens gemeldet.
  try {
    await connection.close();
  } catch (error) {
    io.err(`Hinweis: Verbindung nicht sauber geschlossen (${safeFailureSummary(error)}).`);
  }

  if (created === undefined) {
    if (ports.isDatabaseRejection(createFailure)) {
      io.err(`Restaurant nicht angelegt (${safeFailureSummary(createFailure)}).`);
    } else {
      io.err(
        `Ausgang unklar (${safeFailureSummary(createFailure)}) – Tenant-ID ${tenantId} prüfen, Befehl nicht wiederholen.`,
      );
    }
    return 1;
  }
  if (!created.ok) {
    io.err(`Restaurant nicht angelegt (${created.error}).`);
    return 1;
  }
  if (!args.invite) return 0;

  let invitation: CreateInvitationResult;
  try {
    invitation = await ports.createInvitation(
      { tenantId: created.tenantId, purpose: 'owner_setup' },
      deps,
    );
  } catch (error) {
    io.err(catchUp(safeFailureSummary(error)));
    return 1;
  }
  if (!invitation.ok) {
    io.err(catchUp(invitation.error));
    return 1;
  }
  io.out(
    [
      `Einladungs-Link  ${invitationLink(invitation.token)}`,
      '  einmalig, gilt 7 Tage; an die Adresse des Servers anhaengen und von Hand weitergeben',
    ].join('\n'),
  );
  return 0;
}
