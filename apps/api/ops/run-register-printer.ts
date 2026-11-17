import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { RegisterPrinterResult } from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseRegisterPrinterArgs, REGISTER_PRINTER_USAGE } from './register-printer-args.js';

// Ablauf von `pnpm printer:register` (Muster ADR 0026 Nachtrag 2026-11-11), ohne Prozess-Seiteneffekte: Umgebung,
// Verbindung und Anmelden des Druckers kommen als Ports herein. Der Befehl laeuft als Laufzeitrolle unter dem Tenant
// (RLS greift), nie als Eigentuemer.
//
// Der Schluessel gilt bis zum Widerruf (ADR 0058) und steht deshalb genau einmal auf stdout, in der Zeile, die der
// Betreiber in die Weboberflaeche des Druckers uebertraegt; nie auf stderr, nie in einer Fehlermeldung. Das Etikett
// ist Freitext und wird nicht zurueckgespiegelt. Ueber Fehler nur Klasse und SQLSTATE.

type Env = Readonly<Record<string, string | undefined>>;

export type RegisterPrinterForTenantResult =
  RegisterPrinterResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface RegisterPrinterPorts {
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Anlegen auf.
  pingRuntime(): Promise<void>;
  // Legt den Drucker beim Restaurant unter dieser ID an; gibt es dort keines, entsteht nichts.
  register(tenantId: string, label: string | undefined): Promise<RegisterPrinterForTenantResult>;
}

export interface RegisterPrinterIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseRegisterPrinterArgs>, { ok: true }>,
  io: RegisterPrinterIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(REGISTER_PRINTER_USAGE);
  return 2;
}

export async function runRegisterPrinter(
  argv: readonly string[],
  env: Env,
  ports: RegisterPrinterPorts,
  io: RegisterPrinterIo,
): Promise<number> {
  const args = parseRegisterPrinterArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return rejectArgs(args, io);

  // Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und traefe womoeglich eine andere
  // Datenbank als die gemeinte.
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Befehl liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return 1;
  }
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return 1;
  }
  try {
    await ports.pingRuntime();
  } catch (error) {
    io.err(`Abbruch: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`);
    return 1;
  }

  let result: RegisterPrinterForTenantResult;
  try {
    result = await ports.register(args.tenantId, args.label);
  } catch (error) {
    // Riss die Verbindung erst beim Abschluss, kann der Drucker trotzdem entstanden sein; ohne Schluessel kann er
    // sich aber nie ausweisen. Ein zweiter Lauf legt einen neuen Drucker mit eigenem Schluessel an.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – kein Schlüssel ausgegeben. Der Befehl kann wiederholt werden.`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(
      result.error === 'tenant_not_found'
        ? 'Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts angelegt.'
        : `Nichts angelegt: Der Kern lehnt den Drucker ab (${result.error}).`,
    );
    return 1;
  }

  io.out(`Drucker angelegt für Restaurant ${args.tenantId}`);
  io.out(`Geräte-ID  ${result.device_id}`);
  io.out(`Schlüssel  ${result.token}`);
  io.out(
    '  erscheint nur dieses eine Mal und liegt danach nur als Hash vor; nicht in Dateien, Chats oder Tickets kopieren',
  );
  io.out('In der Weboberfläche des Druckers unter CloudPRNT eintragen:');
  io.out('  Server-URL  https://<Rechner-IP>:<Port>/api/cloudprnt');
  io.out('  Benutzer    die Geräte-ID von oben');
  io.out('  Passwort    der Schlüssel von oben');
  return 0;
}
