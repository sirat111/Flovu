import { pgError } from '@fluvo/db';
import {
  MissingRowCountError,
  safeFailureSummary,
  type ImportStreetsResult,
  type MaintenanceClient,
  type MaintenanceConnection,
} from '@fluvo/db/maintenance';
import {
  MAX_STREET_CSV_BYTES,
  safeParseStreetCsv,
  STREET_CSV_HEADER,
  streetDedupeKey,
  uniquePostalCodes,
  type StreetCsvError,
  type StreetRow,
} from '@fluvo/schemas';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import type { StreetSource } from './read-street-source.js';
import type { CheckZonesResult } from './streets-import-zones.js';
import {
  parseStreetsImportArgs,
  STREETS_IMPORT_USAGE,
  type ParsedStreetsImportArgs,
} from './streets-import-args.js';

// Ablauf von `pnpm streets:import` (Muster ADR 0026), ohne Prozess-Seiteneffekte: Datei, Umgebung, Verbindungen und
// Import kommen als Ports herein. Erst wird die ganze Datei geprueft, ganz ohne Datenbank; der Probelauf endet dort.
// Mit `--apply` spielt die Wartungsverbindung der Import-Rolle die Strassen ein (ADR 0029: nur sie darf in `streets`
// schreiben), alles oder nichts. Mit `--tenant` prueft vorher die Laufzeitrolle unter `withTenant`, fuer welche PLZ
// das Restaurant keine Lieferzone hat; eine vertippte ID haelt so auch das Einspielen auf.
//
// Ausgegeben werden nur PLZ und Zahlen, nie Strassen, Orte oder der Pfad der Datei (er kann den Namen des Kunden
// tragen); ueber Fehler nur Klasse und SQLSTATE.

type Env = Readonly<Record<string, string | undefined>>;

export interface StreetsImportPorts {
  readSource(file: string): Promise<StreetSource>;
  // Prueft die Umgebung der Laufzeitrolle. Nur der Text eines `MaintenanceSetupError` wird gezeigt.
  assertRuntimeEnv(env: Env): void;
  // Liest als Laufzeitrolle unter `withTenant`, fuer welche der PLZ das Restaurant keine aktive Zone hat.
  checkZones(tenantId: string, postalCodes: readonly string[]): Promise<CheckZonesResult>;
  // Wartungsverbindung der Import-Rolle.
  openConnection(env: Env): Promise<MaintenanceConnection>;
  // Bekommt die schon geprueften Zeilen, damit die Datei nur einmal geparst wird.
  importStreetRows(
    client: MaintenanceClient,
    rows: readonly StreetRow[],
  ): Promise<ImportStreetsResult>;
  // Hat der Datenbank-Server abgelehnt (dann ist sicher nichts geschrieben)?
  isDatabaseRejection(error: unknown): boolean;
  // Ist stdin ein Terminal? Dann kommt bei `--file -` nichts per Pipe, und der Befehl wartete stumm auf Eingabe.
  stdinIsInteractive(): boolean;
}

export interface StreetsImportIo {
  out(text: string): void;
  err(text: string): void;
}

// Mehr Zeilen helfen beim Berichtigen nicht; die Gesamtzahl steht darunter.
const SHOWN_ERRORS = 20;

// SQLSTATE „insufficient_privilege": Die Verbindung gehoert nicht der Import-Rolle.
const INSUFFICIENT_PRIVILEGE = '42501';

const SOURCE_MESSAGES: Readonly<Record<Exclude<StreetSource, { kind: 'ok' }>['kind'], string>> = {
  missing: 'Abbruch: Die Datei aus --file wurde nicht gefunden. Nichts geschrieben.',
  too_large: `Abbruch: Die Datei ist größer als ${MAX_STREET_CSV_BYTES / 1024 / 1024} MB; die Straßen in mehrere Dateien mit weniger PLZ aufteilen. Nichts geschrieben.`,
  unreadable:
    'Abbruch: Die Datei aus --file lässt sich nicht lesen (kein Zugriff, oder es ist keine Datei). Nichts geschrieben.',
  changed:
    'Abbruch: Die Datei hat sich beim Lesen geändert. Erneut starten, wenn sie fertig geschrieben ist. Nichts geschrieben.',
  not_utf8: 'Abbruch: Die Datei ist nicht in UTF-8 gespeichert. Nichts geschrieben.',
};

function errorText(error: StreetCsvError): string {
  if (error.problem === 'header') {
    return `Zeile ${error.line} · Kopf muss „${STREET_CSV_HEADER}“ sein`;
  }
  if (error.problem === 'malformed') {
    return `Zeile ${error.line} · kein Datensatz mit 4 Feldern (Anführungszeichen oder Kommas prüfen)`;
  }
  return `Zeile ${error.line} · ungültige Felder: ${error.fields.join(', ')}`;
}

function reportBrokenFile(
  errors: readonly StreetCsvError[],
  errorCount: number,
  io: StreetsImportIo,
): void {
  for (const error of errors.slice(0, SHOWN_ERRORS)) io.out(`Fehler  ${errorText(error)}`);
  io.out(
    errorCount > SHOWN_ERRORS
      ? `Fehlerhafte Zeilen  ${errorCount} (${SHOWN_ERRORS} gezeigt)`
      : `Fehlerhafte Zeilen  ${errorCount}`,
  );
  io.out('Nichts geschrieben. Datei berichtigen und erneut prüfen.');
}

interface FileSummary {
  readonly rows: number;
  // Normalform, ohne Doppel, aufsteigend.
  readonly postalCodes: readonly string[];
  // Zeilen, die der Import als schon vorhanden ueberspringt, weil die Datei sie doppelt enthaelt.
  readonly duplicates: number;
}

// Dubletten nach derselben Regel, nach der der Import schreibt (`streetDedupeKey`): So sagt der Probelauf vorher, was
// der Import ueberspringen wird.
function summarize(rows: readonly StreetRow[]): FileSummary {
  const anchors = new Set(rows.map(streetDedupeKey));
  const postalCodes = uniquePostalCodes(rows.map((row) => row.postal_code));
  return { rows: rows.length, postalCodes, duplicates: rows.length - anchors.size };
}

// Eine Datei fuer einen ganzen Landkreis haette Hunderte PLZ; die Zeile bliebe sonst nicht lesbar.
const SHOWN_POSTAL_CODES = 20;

function postalCodesText(codes: readonly string[]): string {
  if (codes.length === 0) return '0';
  const shown = codes.slice(0, SHOWN_POSTAL_CODES).join(', ');
  const more = codes.length - SHOWN_POSTAL_CODES;
  return more > 0 ? `${codes.length} (${shown} und ${more} weitere)` : `${codes.length} (${shown})`;
}

function reportSummary(summary: FileSummary, io: StreetsImportIo): void {
  io.out(`Zeilen     ${summary.rows}`);
  io.out(`PLZ        ${postalCodesText(summary.postalCodes)}`);
  io.out(`Dubletten  ${summary.duplicates}`);
}

function rejectArgs(
  args: Extract<ParsedStreetsImportArgs, { ok: false }>,
  io: StreetsImportIo,
): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(STREETS_IMPORT_USAGE);
  return 2;
}

// Die PLZ ohne Lieferzone des Restaurants aus `--tenant`, vor dem Schreiben gelesen. `undefined`: Abbruch, die
// Meldung steht schon auf stderr.
async function zonesBeforeWriting(
  tenantId: string,
  postalCodes: readonly string[],
  env: Env,
  ports: StreetsImportPorts,
  io: StreetsImportIo,
): Promise<readonly string[] | undefined> {
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch, nichts geschrieben: ${safeFailureSummary(error)}`);
    return undefined;
  }
  let checked: CheckZonesResult;
  try {
    checked = await ports.checkZones(tenantId, postalCodes);
  } catch (error) {
    io.err(
      `Abbruch, nichts geschrieben: Die Lieferzonen ließen sich nicht lesen (${safeFailureSummary(error)}).`,
    );
    return undefined;
  }
  if (!checked.ok) {
    io.err(
      'Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts geschrieben.',
    );
    return undefined;
  }
  return checked.withoutZone;
}

function reportImportFailure(error: unknown, ports: StreetsImportPorts, io: StreetsImportIo): void {
  if (error instanceof MissingRowCountError) {
    // Geworfen vor dem COMMIT, die Transaktion ist zurueckgerollt.
    io.err(
      'Abbruch: Die Datenbank hat beim Einspielen keine Zeilenzahl gemeldet; der Lauf wurde zurückgerollt. Nichts geschrieben.',
    );
    return;
  }
  if (!ports.isDatabaseRejection(error)) {
    // Ein Abriss oder Zeitlimit, auch waehrend des COMMIT, laesst offen, ob die Transaktion galt.
    io.err(
      `Ausgang unklar (${safeFailureSummary(error)}): Ob die Straßen eingespielt sind, ist offen. Den Befehl einfach wiederholen; schon vorhandene Straßen werden übersprungen.`,
    );
    return;
  }
  if (pgError(error).code === INSUFFICIENT_PRIVILEGE) {
    // Der Text der Datenbank nennt Tabelle und Rolle; die feste Meldung sagt, was zu tun ist.
    io.err(
      `Abbruch: Die Datenbank verweigert das Schreiben in die Straßenliste (${INSUFFICIENT_PRIVILEGE}). Einspielen darf nur die Import-Rolle (ADR 0029); FLOVU_MIGRATOR_USER prüfen. Nichts geschrieben.`,
    );
    return;
  }
  io.err(
    `Abbruch: Die Datenbank hat das Einspielen abgelehnt (${safeFailureSummary(error)}). Nichts geschrieben.`,
  );
}

// Spielt ein und schliesst die Verbindung; ein Fehler beim Schliessen verdeckt nie das Ergebnis. `undefined`: Abbruch,
// die Meldung steht schon auf stderr.
async function writeStreets(
  rows: readonly StreetRow[],
  env: Env,
  ports: StreetsImportPorts,
  io: StreetsImportIo,
): Promise<ImportStreetsResult | undefined> {
  let connection: MaintenanceConnection;
  try {
    connection = await ports.openConnection(env);
  } catch (error) {
    io.err(`Abbruch, nichts geschrieben: ${safeFailureSummary(error)}`);
    return undefined;
  }
  let result: ImportStreetsResult | undefined;
  try {
    result = await ports.importStreetRows(connection.client, rows);
  } catch (error) {
    reportImportFailure(error, ports, io);
  }
  try {
    await connection.close();
  } catch (error) {
    io.err(`Hinweis: Verbindung nicht sauber geschlossen (${safeFailureSummary(error)}).`);
  }
  return result;
}

export async function runStreetsImport(
  argv: readonly string[],
  env: Env,
  ports: StreetsImportPorts,
  io: StreetsImportIo,
): Promise<number> {
  const args = parseStreetsImportArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return rejectArgs(args, io);
  if (args.file === '-' && ports.stdinIsInteractive()) {
    io.err(
      'Aufruf falsch: --file - liest die Straßen von stdin, aber es kommt nichts per Pipe (z. B. „… --file - < strassen.csv“).',
    );
    return 2;
  }

  const source = await ports.readSource(args.file);
  if (source.kind !== 'ok') {
    io.err(SOURCE_MESSAGES[source.kind]);
    return 1;
  }
  const parsed = safeParseStreetCsv(source.text);
  if (!parsed.ok) {
    reportBrokenFile(parsed.errors, parsed.errorCount, io);
    return 1;
  }
  if (parsed.rows.length === 0) {
    io.err('Abbruch: Die Datei enthält keine Straßen, nur die Kopfzeile. Nichts geschrieben.');
    return 1;
  }
  const summary = summarize(parsed.rows);
  reportSummary(summary, io);

  if (!args.apply) {
    io.out(
      args.tenantId === undefined
        ? 'Lieferzonen nicht geprüft (nur mit --apply und --tenant)'
        : '--tenant wirkt nur mit --apply; Lieferzonen nicht geprüft',
    );
    io.out('Probelauf: nichts geschrieben, die Datenbank nicht berührt. Einspielen mit --apply.');
    return 0;
  }

  // Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und traefe womoeglich eine andere Datenbank als
  // die Import-Verbindung.
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Lauf ginge gegen die Test-Datenbank. Ohne diese Variablen erneut starten. Nichts geschrieben.',
    );
    return 1;
  }

  const withoutZone =
    args.tenantId === undefined
      ? undefined
      : await zonesBeforeWriting(args.tenantId, summary.postalCodes, env, ports, io);
  if (args.tenantId !== undefined && withoutZone === undefined) return 1;

  const result = await writeStreets(parsed.rows, env, ports, io);
  if (result === undefined) return 1;

  io.out(
    result.inserted === 0
      ? `Eingespielt  0 neu, alle schon vorhanden (${result.skipped})`
      : `Eingespielt  ${result.inserted} neu, ${result.skipped} schon vorhanden oder doppelt`,
  );
  if (withoutZone === undefined) {
    io.out('Lieferzonen nicht geprüft (mit --tenant <Tenant-ID> prüfen)');
  } else if (withoutZone.length === 0) {
    io.out('Ohne Lieferzone  keine');
  } else {
    io.out(`Ohne Lieferzone  ${withoutZone.join(', ')}`);
    io.out(
      '  für diese PLZ schlägt die Annahme keine Straßen vor, bis eine Lieferzone des Restaurants sie abdeckt',
    );
  }
  return 0;
}
