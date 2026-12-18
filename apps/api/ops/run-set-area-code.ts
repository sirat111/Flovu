import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { SetTenantAreaCodeResult } from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseSetAreaCodeArgs, SET_AREA_CODE_USAGE } from './set-area-code-args.js';

// Ablauf von `pnpm tenant:area-code` (Muster ADR 0026 Nachtrag 2026-11-11), ohne Prozess-Seiteneffekte: Umgebung,
// Verbindung und Setzen kommen als Ports herein. Der Befehl laeuft als Laufzeitrolle unter dem Tenant (RLS greift), nie
// als Eigentuemer. Ausgegeben werden nur Anzahlen, nie eine Rufnummer; ueber Fehler nur Klasse und SQLSTATE.

type Env = Readonly<Record<string, string | undefined>>;

export type SetAreaCodeForTenantResult =
  SetTenantAreaCodeResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface SetAreaCodePorts {
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Umstellen auf.
  pingRuntime(): Promise<void>;
  // Setzt die Vorwahl beim Restaurant unter dieser ID und stellt dessen Bestand um; gibt es dort keines, geschieht nichts.
  setAreaCode(tenantId: string, areaCode: string | null): Promise<SetAreaCodeForTenantResult>;
}

export interface SetAreaCodeIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseSetAreaCodeArgs>, { ok: true }>,
  io: SetAreaCodeIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(SET_AREA_CODE_USAGE);
  return 2;
}

export async function runSetAreaCode(
  argv: readonly string[],
  env: Env,
  ports: SetAreaCodePorts,
  io: SetAreaCodeIo,
): Promise<number> {
  const args = parseSetAreaCodeArgs(argv, {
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

  let result: SetAreaCodeForTenantResult;
  try {
    result = await ports.setAreaCode(args.tenantId, args.areaCode);
  } catch (error) {
    // Alles laeuft in einer Transaktion: Ist sie gescheitert, ist weder die Vorwahl gesetzt noch etwas umgestellt.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – nichts umgestellt. Der Befehl kann wiederholt werden.`,
    );
    return 1;
  }
  if (!result.ok && result.error === 'same_as_main_phone') {
    io.err(
      'Nichts umgestellt (same_as_main_phone): Unter dieser Vorwahl wäre das Telefon gleich der Durchstellnummer. Erst ändert der Inhaber Telefon oder Durchstellnummer.',
    );
    return 1;
  }
  if (!result.ok) {
    io.err(
      result.error === 'tenant_not_found'
        ? 'Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts umgestellt.'
        : `Nichts umgestellt: Der Kern lehnt die Vorwahl ab (${result.error}).`,
    );
    return 1;
  }

  if (!result.changed) {
    io.out(`Unverändert: Restaurant ${args.tenantId} hat diese Ortsvorwahl schon.`);
    return 0;
  }
  io.out(
    args.areaCode === null
      ? `Ortsvorwahl zurückgenommen für Restaurant ${args.tenantId}`
      : `Ortsvorwahl 0${args.areaCode} gesetzt für Restaurant ${args.tenantId}`,
  );
  io.out(`Kundeneinträge umgestellt: ${result.customers_rekeyed}`);
  io.out(`Bestellungen umgestellt: ${result.orders_rekeyed}`);
  io.out(`Zusammengeführt (älterer Eintrag gelöscht): ${result.customers_merged}`);
  return 0;
}
