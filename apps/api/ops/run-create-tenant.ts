import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { CreateInvitationInput, CreateInvitationResult } from '@fluvo/schemas';
import { invitationLink } from '../src/invitation-link.js';
import { CREATE_TENANT_USAGE, parseCreateTenantArgs } from './create-tenant-args.js';
import {
  createTenantOnce,
  type CreateTenantStepPorts,
  type OpsDeps,
  type OpsIo,
} from './create-tenant-step.js';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';

// Ablauf von `pnpm tenant:create` (ADR 0026 Teilentscheidung 6-A), ohne Prozess-Seiteneffekte: Datenbank,
// Kern-Befehle und Ausgabe kommen als Ports herein. Das Anlegen selbst steht in `create-tenant-step.ts`. Der Name
// des Restaurants und der Link gehen nie in eine Meldung.

type Env = Readonly<Record<string, string | undefined>>;
type Deps = OpsDeps;

export interface CreateTenantPorts extends CreateTenantStepPorts {
  // Prueft die Umgebung der Laufzeitrolle, ueber die die Einladung entsteht. Nur der Text eines
  // `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so auf, bevor es das Restaurant gibt.
  pingRuntime(): Promise<void>;
  createInvitation(input: CreateInvitationInput, deps: Deps): Promise<CreateInvitationResult>;
}

export type CreateTenantIo = OpsIo;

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
  const args = parseCreateTenantArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) {
    if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
      io.err(DATABASE_HOST_MESSAGES[args.error]);
      return 1;
    }
    if (args.error === 'invalid_input') {
      io.err(`Ungueltige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
    }
    io.err(CREATE_TENANT_USAGE);
    return 2;
  }

  // Alles, was die Einladung verhindern koennte, vor dem Anlegen pruefen. Unter einer Testkennung
  // landete die Einladung womoeglich in einer anderen Datenbank als das Restaurant.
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

  const created = await createTenantOnce(ports, env, args.input, deps, io);
  if (!created.ok) return 1;
  // Erst nach der Tenant-ID: die steht immer als Erstes auf stdout.
  if (args.input.is_test === true) {
    io.out(
      'Art              TEST-Restaurant (Testmarke gesetzt: seine Anrufe und Bestellungen zaehlen als Test, nicht fuer Provision und Kennzahlen)',
    );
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
