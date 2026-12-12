import { safeFailureSummary } from '@fluvo/db/maintenance';
import {
  type DeletionRegisterEntry,
  DeletionRegisterEntrySchema,
  MAX_REPLAY_TARGETS,
  type ReplayErasuresInput,
  type ReplayErasuresResult,
} from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import type { StreetSource } from './read-street-source.js';
import { parseRegisterApplyArgs, REGISTER_APPLY_USAGE } from './register-apply-args.js';

// Ablauf von `pnpm register:apply` (ADR 0066 Abschnitt 7), ohne Prozess-Seiteneffekte. Nach einem Rueckspielen und vor
// dem Start holt der Befehl jede Loeschung aus dem Loeschregister nach: Der Sicherungs-Container hat die Register-Objekte
// vom zweiten Ort geholt und geoeffnet (`register-fetch`, `register-decrypt`); hier kommt nur die personenfreie Liste an,
// kein Zugang zum zweiten Ort. Erst wird die ganze Liste geprueft — ist eine Zeile kaputt, geschieht nichts —, dann je
// Restaurant mit der Laufzeitrolle unter `withTenant` nachgeholt (RLS greift). Was es im zurueckgespielten Stand nicht
// gibt, ueberspringt der Kern ohne Fehler; ein zweiter Lauf aendert nichts. Ausgegeben werden Zeilennummern, Kennungen
// und Anzahlen; ueber Fehler nur Klasse und SQLSTATE.

type Env = Readonly<Record<string, string | undefined>>;

// Die Liste ist personenfrei und je Eintrag rund 200 Bytes; das reicht fuer mehrere hunderttausend Eintraege.
export const MAX_REGISTER_LIST_BYTES = 64 * 1024 * 1024;

// Wie viele kaputte Zeilen die Meldung hoechstens einzeln nennt.
const MAX_REPORTED_LINES = 20;

export interface RegisterApplyPorts {
  readSource(file: string): Promise<StreetSource>;
  stdinIsInteractive(): boolean;
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Meldet sich einmal als Laufzeitrolle an: falsche Zugangsdaten fallen so vor dem Nachholen auf.
  pingRuntime(): Promise<void>;
  replay(tenantId: string, input: ReplayErasuresInput): Promise<ReplayErasuresResult>;
}

export interface RegisterApplyIo {
  out(text: string): void;
  err(text: string): void;
}

const SOURCE_MESSAGES: Readonly<Record<Exclude<StreetSource['kind'], 'ok'>, string>> = {
  missing: 'Abbruch: Die Liste gibt es nicht.',
  unreadable: 'Abbruch: Die Liste ist nicht lesbar.',
  too_large: `Abbruch: Die Liste ist größer als ${MAX_REGISTER_LIST_BYTES / 1024 / 1024} MB.`,
  changed: 'Abbruch: Die Liste wurde beim Lesen größer — wird sie noch geschrieben?',
  not_utf8: 'Abbruch: Die Liste ist kein UTF-8.',
};

type Parsed =
  | { readonly ok: true; readonly entries: readonly DeletionRegisterEntry[] }
  | { readonly ok: false; readonly badLines: readonly number[] };

function parseLines(text: string): Parsed {
  const entries: DeletionRegisterEntry[] = [];
  const badLines: number[] = [];
  text.split('\n').forEach((raw, index) => {
    const content = raw.trim();
    if (content === '') return;
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch {
      // Kein JSON: Die Zeile zaehlt als kaputt, ihr Inhalt erscheint nirgends.
      badLines.push(index + 1);
      return;
    }
    const entry = DeletionRegisterEntrySchema.safeParse(value);
    if (entry.success) entries.push(entry.data);
    else badLines.push(index + 1);
  });
  return badLines.length > 0 ? { ok: false, badLines } : { ok: true, entries };
}

type Target = ReplayErasuresInput['targets'][number];

// Je Restaurant die Ziele, ohne Doppel: Nach einem frueheren Rueckspielen kann dasselbe Ziel mehrfach im Register stehen.
function targetsByTenant(entries: readonly DeletionRegisterEntry[]): Map<string, Target[]> {
  const byTenant = new Map<string, Map<string, Target>>();
  for (const entry of entries) {
    const targets = byTenant.get(entry.tenant_id) ?? new Map<string, Target>();
    targets.set(`${entry.target_kind}:${entry.target_id}`, {
      target_kind: entry.target_kind,
      target_id: entry.target_id,
    });
    byTenant.set(entry.tenant_id, targets);
  }
  const sorted = new Map<string, Target[]>();
  for (const tenantId of [...byTenant.keys()].sort()) {
    sorted.set(tenantId, [...(byTenant.get(tenantId)?.values() ?? [])]);
  }
  return sorted;
}

// Stuecke fuer den Kern, hoechstens `size` Ziele. Alle Ziele mit derselben Kennung (Kundendaten und Notizen einer
// Bestellung) bleiben im selben Stueck: Der Kern zaehlt Bestellungen je Aufruf, getrennt zaehlte er sie doppelt.
function chunks(targets: readonly Target[], size: number): Target[][] {
  const groups = new Map<string, Target[]>();
  for (const target of targets) {
    const group = groups.get(target.target_id) ?? [];
    group.push(target);
    groups.set(target.target_id, group);
  }
  const out: Target[][] = [];
  let current: Target[] = [];
  for (const group of groups.values()) {
    if (current.length + group.length > size) {
      out.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length > 0) out.push(current);
  return out;
}

function rejectArgs(
  args: Exclude<ReturnType<typeof parseRegisterApplyArgs>, { ok: true }>,
  io: RegisterApplyIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  io.err(REGISTER_APPLY_USAGE);
  return 2;
}

async function readEntries(
  file: string,
  ports: RegisterApplyPorts,
  io: RegisterApplyIo,
): Promise<readonly DeletionRegisterEntry[] | undefined> {
  const source = await ports.readSource(file);
  if (source.kind !== 'ok') {
    io.err(SOURCE_MESSAGES[source.kind]);
    return undefined;
  }
  const parsed = parseLines(source.text);
  if (!parsed.ok) {
    const shown = parsed.badLines.slice(0, MAX_REPORTED_LINES).map((n) => `Zeile ${n}`);
    const more = parsed.badLines.length - shown.length;
    io.err(
      `Abbruch, nichts nachgeholt: ungültige Einträge in ${shown.join(', ')}${more > 0 ? ` und ${more} weiteren` : ''}.`,
    );
    return undefined;
  }
  return parsed.entries;
}

async function checkRuntime(
  env: Env,
  ports: RegisterApplyPorts,
  io: RegisterApplyIo,
): Promise<boolean> {
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return false;
  }
  try {
    await ports.pingRuntime();
  } catch (error) {
    io.err(`Abbruch: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`);
    return false;
  }
  return true;
}

export async function runRegisterApply(
  argv: readonly string[],
  env: Env,
  ports: RegisterApplyPorts,
  io: RegisterApplyIo,
): Promise<number> {
  const args = parseRegisterApplyArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return rejectArgs(args, io);
  // Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und traefe womoeglich eine andere Datenbank.
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Befehl liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return 1;
  }
  if (args.file === '-' && ports.stdinIsInteractive()) {
    io.err('Abbruch: --file - erwartet die Liste über eine Pipe, nicht von der Tastatur.');
    io.err(REGISTER_APPLY_USAGE);
    return 2;
  }

  const entries = await readEntries(args.file, ports, io);
  if (entries === undefined) return 1;
  if (!(await checkRuntime(env, ports, io))) return 1;

  const byTenant = targetsByTenant(entries);
  io.out(`Einträge im Register  ${entries.length}`);
  io.out(`Restaurants           ${byTenant.size}`);
  let customers = 0;
  let orders = 0;
  let tickets = 0;
  for (const [tenantId, targets] of byTenant) {
    let tenantCustomers = 0;
    let tenantOrders = 0;
    let tenantTickets = 0;
    for (const part of chunks(targets, MAX_REPLAY_TARGETS)) {
      let result: ReplayErasuresResult;
      try {
        result = await ports.replay(tenantId, { targets: part, actor: 'system' });
      } catch (error) {
        io.err(
          `Abbruch bei Restaurant ${tenantId}: ${safeFailureSummary(error)} – Befehl kann wiederholt werden.`,
        );
        return 1;
      }
      if (!result.ok) {
        io.err(`Abbruch bei Restaurant ${tenantId}: ungültig (${result.error}).`);
        return 1;
      }
      tenantCustomers += result.customer_entries;
      tenantOrders += result.orders;
      tenantTickets += result.callback_tickets ?? 0;
    }
    io.out(
      `  ${tenantId}  Kundeneinträge ${tenantCustomers}  Bestellungen ${tenantOrders}  Rückruf-Zettel ${tenantTickets}`,
    );
    customers += tenantCustomers;
    orders += tenantOrders;
    tickets += tenantTickets;
  }
  io.out(
    `Nachgeholt: Kundeneinträge ${customers}, Bestellungen ${orders}, Rückruf-Zettel ${tickets}`,
  );
  io.out('Was schon weg war oder im zurückgespielten Stand fehlte, ist übersprungen.');
  return 0;
}
