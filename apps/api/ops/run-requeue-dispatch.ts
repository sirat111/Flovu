import { safeFailureSummary } from '@fluvo/db/maintenance';
import type { RequeueFailedDispatchResult } from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseRequeueDispatchArgs, REQUEUE_DISPATCH_USAGE } from './requeue-dispatch-args.js';

// Ablauf von `pnpm dispatch:requeue` (ADR 0056 Punkt 8, Muster ADR 0026 Nachtrag 2026-11-11), ohne
// Prozess-Seiteneffekte: Umgebung, Verbindung und Kern-Befehl kommen als Ports herein. Der Befehl laeuft
// als Laufzeitrolle unter dem Tenant (RLS greift), nie als Eigentuemer. Ausgegeben werden nur IDs,
// Anzahlen und Codes; ueber Fehler nur Klasse und SQLSTATE.

type Env = Readonly<Record<string, string | undefined>>;

export interface RequeueDispatchPorts {
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Befehl auf.
  pingRuntime(): Promise<void>;
  requeue(tenantId: string, orderId: string): Promise<RequeueFailedDispatchResult>;
}

export interface RequeueDispatchIo {
  out(text: string): void;
  err(text: string): void;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseRequeueDispatchArgs>, { ok: true }>,
  io: RequeueDispatchIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungueltige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(REQUEUE_DISPATCH_USAGE);
  return 2;
}

export async function runRequeueDispatch(
  argv: readonly string[],
  env: Env,
  ports: RequeueDispatchPorts,
  io: RequeueDispatchIo,
): Promise<number> {
  const args = parseRequeueDispatchArgs(argv, {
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

  let result: RequeueFailedDispatchResult;
  try {
    result = await ports.requeue(args.tenantId, args.orderId);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)} – Befehl kann wiederholt werden.`);
    return 1;
  }
  if (!result.ok) {
    const words =
      result.error === 'order_not_found' ? 'Bestellung im Restaurant nicht gefunden' : 'ungueltig';
    io.err(`Nichts geaendert: ${words} (${result.error}).`);
    return 1;
  }
  io.out(`Wieder angestossen  ${result.requeued}`);
  for (const [code, count] of Object.entries(result.byCode)) {
    io.out(`  ${code.padEnd(32)} ${count}`);
  }
  if ('event_invalid' in result.byCode) {
    // Die Ereignisform aendert das Wiederanstossen nicht: Ohne neuen Code endet die Zeile sofort wieder.
    io.out(
      '  Hinweis: event_invalid scheitert sofort wieder, solange der Code es nicht lesen kann.',
    );
  }
  if (result.requeued === 0) io.out('  keine gescheiterte Zustellung zu dieser Bestellung');
  return 0;
}
