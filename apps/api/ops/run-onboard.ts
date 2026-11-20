import {
  planMenuImport,
  planTenantImport,
  type ImportMenuOptions,
  type ImportMenuResult,
} from '@fluvo/core';
import { safeFailureSummary, type MaintenanceClient } from '@fluvo/db/maintenance';
import {
  countMenuImport,
  IMPORT_ISSUE_TEXT,
  ImportSheetSchema,
  MAX_IMPORT_CSV_BYTES,
  menuImportSourceSha256,
  TENANT_SHEET,
  TENANT_SHEET_ISSUE_TEXT,
  type CreateInvitationResult,
  type CreateTenantInput,
  type MenuImportCounts,
  type MenuImportFiles,
  type MenuImportPlan,
  type TenantContactValues,
  type TenantIdentity,
} from '@fluvo/schemas';
import { invitationLink } from '../src/invitation-link.js';
import { createTenantOnce, type OpsDeps, type OpsIo } from './create-tenant-step.js';
import {
  ONBOARD_COMMAND,
  ONBOARD_USAGE,
  parseOnboardArgs,
  type ParsedOnboardArgs,
} from './onboard-args.js';
import type { CustomerStream, CustomerStreamProblem } from './customer-folder-stream.js';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import {
  CUSTOMER_FILES,
  type CustomerFileName,
  type CustomerFolder,
} from './read-customer-folder.js';
import type { CreateTenantPorts } from './run-create-tenant.js';

// Ablauf von `pnpm onboard`, ohne Prozess-Seiteneffekte: Ordner, Datenbank, Kern-Befehle und Ausgabe kommen als
// Ports herein. Erst werden die Dateien geprüft, ganz ohne Datenbank; der Probelauf endet dort. Mit
// `--apply` entsteht das Restaurant (Wartungsverbindung), dann die Karte (Laufzeitrolle, genau dieses Restaurant),
// zuletzt auf Wunsch die Einladung. Ist das Restaurant angelegt, steht seine Tenant-ID auf stdout, bevor etwas
// anderes scheitern kann, und jede spätere Fehlermeldung sagt, wie es ohne zweites Restaurant weitergeht.
//
// Mit `--stdin` kommt der Ordner statt von der Platte als eine Zeile von `pnpm onboard:pack` (ADR 0057), damit auf
// dem Server nie eine Datei liegt; danach läuft alles wie mit `--dir`.
//
// Mit `--tenant` geht die Karte in ein schon angelegtes Restaurant. Davor wird `restaurant.csv` mit dem Restaurant
// unter dieser ID verglichen: Eine vertippte ID soll nie Karte und Einladung in ein fremdes Restaurant lenken.
// `--tenant` mit `--invite` ohne `--apply` stellt nur die Einladung aus, nach demselben Abgleich und nur, wenn die
// Karte schon gefüllt ist.
//
// Name des Restaurants, Adresse, Telefon, Ordnerpfad und Zelleninhalte gehen nie in eine Meldung (Zeitzone und
// Tagesgrenze der Zusammenfassung sind geprüfte, personenfreie Werte); der Link nur in die Erfolgszeile.

type Env = Readonly<Record<string, string | undefined>>;

export interface OnboardPorts extends CreateTenantPorts {
  readFolder(dir: string): Promise<CustomerFolder>;
  // Liest den Ordner bei `--stdin` aus der Zeile von `pnpm onboard:pack`.
  readStream(): Promise<CustomerStream>;
  // Ist stdin ein Terminal? Dann kommt bei `--stdin` nichts per Pipe, und der Befehl wartete stumm auf Eingabe.
  stdinIsInteractive(): boolean;
  // Liest als Laufzeitrolle das Restaurant unter dieser ID; `undefined`, wenn es dort keines gibt. Ein Lesefehler
  // wird geworfen und nie als „gibt es nicht" gedeutet.
  readTenant(tenantId: string): Promise<TenantIdentity | undefined>;
  // Importiert unter der Laufzeitrolle in genau dieses Restaurant und setzt in derselben Transaktion Adresse und
  // Telefon, wenn `contact` sie nennt. Lehnt der Import ab, bleibt auch daran alles, wie es war.
  importMenu(
    tenantId: string,
    plan: MenuImportPlan,
    deps: OpsDeps,
    options: ImportMenuOptions,
    contact: TenantContactValues | undefined,
  ): Promise<ImportMenuResult>;
  // Hat das Restaurant unter dieser ID noch keine Kategorie und kein Gericht?
  menuIsEmpty(tenantId: string): Promise<boolean>;
  // Die Tenant-IDs aller Restaurants mit gleichem Namen (ohne Groß/klein und überzählige Leerzeichen) und gleicher
  // Zeitzone, über die Wartungsverbindung, auf der gleich angelegt würde.
  findSameTenants(client: MaintenanceClient, tenant: CreateTenantInput): Promise<readonly string[]>;
}

type Files = Extract<CustomerFolder, { kind: 'ok' }>['files'];

interface CheckedTenant {
  readonly tenant: CreateTenantInput;
  readonly contact: TenantContactValues | undefined;
}

interface Checked extends CheckedTenant {
  readonly plan: MenuImportPlan;
  readonly sourceSha256: string;
}

const UNREADABLE =
  'Die Datei lässt sich nicht lesen (kein Zugriff, eine symbolische Verknüpfung, oder es ist keine Datei).';

// Eine Meldung im Raster Datei · Zeile · Spalte · Grund.
function gridLine(
  kind: 'Fehler' | 'Hinweis',
  sheet: string,
  row: number | null,
  column: string | null,
  text: string,
): string {
  const where = row === null ? 'ganze Datei' : `Zeile ${row}`;
  return `${kind}  ${sheet} · ${where} · ${column === null ? '–' : `Spalte ${column}`} · ${text}`;
}

function countsLine(counts: MenuImportCounts): string {
  return `Kategorien ${counts.categories}, Größen ${counts.sizes}, Gerichte ${counts.items}, Zutaten ${counts.ingredients}, Extras ${counts.extras}, Wahlgruppen ${counts.choice_groups}, Auswahlen ${counts.choices}`;
}

function bytesOf(files: Files, name: CustomerFileName): Uint8Array | undefined {
  const file = files[name];
  return file.kind === 'ok' ? file.bytes : undefined;
}

// Eine zu große oder unlesbare Datei gilt nicht als fehlend; ohne sie wären alle weiteren Meldungen Folgefehler.
function blockedFiles(files: Files, names: readonly CustomerFileName[]): string[] {
  return names.flatMap((name) => {
    const kind = files[name].kind;
    if (kind === 'too_large') {
      const text =
        name === TENANT_SHEET
          ? TENANT_SHEET_ISSUE_TEXT.file_too_large
          : IMPORT_ISSUE_TEXT.file_too_large;
      return [gridLine('Fehler', name, null, null, text)];
    }
    return kind === 'unreadable' ? [gridLine('Fehler', name, null, null, UNREADABLE)] : [];
  });
}

// Prüft nur `restaurant.csv`, ohne Datenbank; für die Einladung allein spielen die Kartendateien keine Rolle.
// `undefined`: Es gab Fehler, sie stehen auf stdout.
function checkTenantSheet(files: Files, io: OpsIo): CheckedTenant | undefined {
  const blocked = blockedFiles(files, [TENANT_SHEET]);
  if (blocked.length > 0) {
    blocked.forEach((line) => {
      io.out(line);
    });
    return undefined;
  }
  const tenant = planTenantImport(bytesOf(files, TENANT_SHEET));
  if (tenant.ok) return { tenant: tenant.input, contact: tenant.contact };
  for (const e of tenant.errors) {
    io.out(gridLine('Fehler', e.sheet, e.row, e.column, TENANT_SHEET_ISSUE_TEXT[e.reason]));
  }
  return undefined;
}

// Prüft die Dateien ohne Datenbank und schreibt Fehler und Hinweise auf stdout. `undefined`: Es gab Fehler.
async function checkFiles(files: Files, io: OpsIo): Promise<Checked | undefined> {
  const blocked = blockedFiles(files, CUSTOMER_FILES);
  if (blocked.length > 0) {
    blocked.forEach((line) => {
      io.out(line);
    });
    return undefined;
  }

  const tenant = planTenantImport(bytesOf(files, TENANT_SHEET));
  const menuFiles: MenuImportFiles = Object.fromEntries(
    ImportSheetSchema.options.flatMap((sheet) => {
      const bytes = bytesOf(files, sheet);
      return bytes === undefined ? [] : [[sheet, bytes] as const];
    }),
  );
  const menu = planMenuImport(menuFiles);

  if (!tenant.ok) {
    for (const e of tenant.errors) {
      io.out(gridLine('Fehler', e.sheet, e.row, e.column, TENANT_SHEET_ISSUE_TEXT[e.reason]));
    }
  }
  if (!menu.ok) {
    for (const e of menu.errors) {
      io.out(gridLine('Fehler', e.sheet, e.row, e.column, IMPORT_ISSUE_TEXT[e.reason]));
    }
  }
  for (const h of menu.hints) {
    io.out(gridLine('Hinweis', h.sheet, h.row, h.column, IMPORT_ISSUE_TEXT[h.reason]));
  }
  if (!tenant.ok || !menu.ok) return undefined;

  return {
    tenant: tenant.input,
    contact: tenant.contact,
    plan: menu.plan,
    sourceSha256: await menuImportSourceSha256(menuFiles),
  };
}

// Woher der Ordner in Hinweisen zum Weitermachen kommt: Bei einem Lauf mit `--stdin` liegt er auf dem Server nicht,
// ein Hinweis auf `--dir` führte dort ins Leere. Der Ordner wird nie genannt: Sein Pfad kann den Namen des Kunden
// tragen.
type SourceArg = '--dir <Kunden-Ordner>' | '--stdin';

// Ein Aufruf zum Weitermachen. Bei `--stdin` läuft der Befehl im Betreiber-Container, wo es `pnpm onboard` nicht
// gibt: Gestartet wird er dort über einen langen Aufruf (ssh, docker compose, node), den nur der Betreiber kennt. Der
// Hinweis nennt deshalb nur die Schalter für denselben Aufruf; der Ordner liegt nur beim Betreiber, die Zeile muss
// wieder über die Leitung kommen.
function commandWith(source: SourceArg, rest: string): string {
  return source === '--stdin'
    ? `derselbe Aufruf wie eben mit frisch gepackter Zeile aus „pnpm --silent onboard:pack“ per Leitung, aber hinten statt der bisherigen Schalter genau: ${source} ${rest}`
    : `${ONBOARD_COMMAND} ${source} ${rest}`;
}

// Der Aufruf, der die Karte in das schon angelegte Restaurant nachholt.
function resumeCommand(source: SourceArg, tenantId: string): string {
  return commandWith(source, `--tenant ${tenantId} --apply [--invite]`);
}

// Wie es nach einem angelegten Restaurant ohne Karte weitergeht.
function resume(source: SourceArg, tenantId: string): string {
  return `Befehl nicht ohne --tenant wiederholen, sonst entsteht ein zweites Restaurant. Nachholen mit: ${resumeCommand(source, tenantId)}`;
}

// Der Aufruf, der für ein eingerichtetes Restaurant nur die Einladung ausstellt.
function inviteCommand(source: SourceArg, tenantId: string): string {
  return commandWith(source, `--tenant ${tenantId} --invite`);
}

// Ein Import ist eine einzige Transaktion: Ein zweiter Lauf importiert entweder, oder er meldet eine gefüllte Karte.
// Bei einem eben angelegten Restaurant hat noch niemand sonst Zugang; dann ging der erste Import durch.
function secondRun(source: SourceArg, tenantId: string): string {
  return `Meldet der zweite Lauf menu_not_empty, ist die Karte schon vollständig importiert; die Einladung dann mit: ${inviteCommand(source, tenantId)}`;
}

function reportRefusedImport(
  source: SourceArg,
  result: Extract<ImportMenuResult, { ok: false }>,
  tenantId: string,
  createdNow: boolean,
  io: OpsIo,
): void {
  if ('source' in result) {
    const where = `${result.source.sheet} Zeile ${result.source.row}, Grund ${result.error}`;
    if (createdNow) {
      io.err(`Karte nicht importiert: ${where}. Die Karte ist leer geblieben.`);
      io.err(
        `Restaurant ${tenantId} ist angelegt. Dateien berichtigen. ${resume(source, tenantId)}`,
      );
    } else {
      io.err(
        `Karte nicht importiert: ${where}. Nichts geändert; Dateien berichtigen und den Befehl erneut ausführen.`,
      );
    }
    return;
  }
  if (createdNow) {
    // Bei einem eben angelegten Restaurant kann beides nicht sein.
    io.err(
      `Karte nicht importiert (${result.error}): Das passt nicht zu einem eben angelegten Restaurant; nichts importiert.`,
    );
    io.err(`Restaurant ${tenantId} ist angelegt. ${resume(source, tenantId)}`);
    return;
  }
  io.err(
    result.error === 'menu_not_empty'
      ? `Karte nicht importiert (menu_not_empty): Die Karte dieses Restaurants ist nicht leer. Nichts geändert. Ist sie schon vollständig und fehlt nur die Einladung: ${inviteCommand(source, tenantId)}`
      : 'Karte nicht importiert (menu_not_found): Dieses Restaurant hat keine Karte. Nichts geändert.',
  );
}

// Gleich geschrieben, auch wenn die eine Seite Umlaute zusammengesetzt und die andere zerlegt speichert.
const sameText = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC');

// Vergleicht `restaurant.csv` mit dem Restaurant unter der ID aus `--tenant`. true: Es ist dasselbe.
async function matchesExistingTenant(
  ports: OnboardPorts,
  tenantId: string,
  expected: CreateTenantInput,
  io: OpsIo,
): Promise<boolean> {
  let actual: TenantIdentity | undefined;
  try {
    actual = await ports.readTenant(tenantId);
  } catch (error) {
    // Ein Lesefehler sagt nichts darüber, ob es das Restaurant gibt: nie als „gibt es nicht" melden.
    io.err(
      `Ausgang unklar (${safeFailureSummary(error)}): Das Restaurant zu --tenant ließ sich nicht lesen. Nichts geändert; denselben Befehl mit --tenant wiederholen, nicht ohne --tenant neu starten.`,
    );
    return false;
  }
  if (actual === undefined) {
    io.err('Abbruch: Unter der Tenant-ID aus --tenant gibt es kein Restaurant. Nichts geändert.');
    return false;
  }
  const differing = [
    ...(sameText(actual.name, expected.name) ? [] : ['Name']),
    ...(actual.timezone === expected.timezone ? [] : ['Zeitzone']),
  ];
  if (differing.length === 0) return true;
  io.err(
    `Abbruch, nichts geändert: ${TENANT_SHEET} passt nicht zum Restaurant unter dieser Tenant-ID (abweichend: ${differing.join(', ')}). Tenant-ID und Datei prüfen.`,
  );
  return false;
}

function reportWrongCall(args: Extract<ParsedOnboardArgs, { ok: false }>, io: OpsIo): number {
  if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
    io.err(DATABASE_HOST_MESSAGES[args.error]);
    return 1;
  }
  if (args.error === 'invalid_input') {
    io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
  }
  io.err(ONBOARD_USAGE);
  return 2;
}

function reportDryRun(checked: Checked, createdNow: boolean, io: OpsIo): void {
  io.out(
    `Restaurant       Zeitzone ${checked.tenant.timezone}, Tagesgrenze ${checked.tenant.business_day_cutoff}`,
  );
  // Nur ob, nie was: Adresse und Telefon stehen in keiner Ausgabe.
  io.out(`Adresse, Telefon ${checked.contact === undefined ? 'nicht angegeben' : 'angegeben'}`);
  io.out(`Karte            ${countsLine(countMenuImport(checked.plan))}`);
  io.out(
    createdNow
      ? 'Probelauf: nichts geschrieben. Was erst der Kern beim Schreiben ablehnt, zeigt sich mit --apply; die Karte bleibt dann leer.'
      : 'Probelauf: nichts geschrieben, die Datenbank nicht berührt. Ob die Dateien zum Restaurant aus --tenant passen und seine Karte leer ist, zeigt sich mit --apply.',
  );
}

// Alles, was Import und Einladung verhindern könnte, vor dem Anlegen prüfen: Beide laufen über die Laufzeitrolle.
async function runtimeReady(env: Env, ports: OnboardPorts, io: OpsIo): Promise<boolean> {
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Lauf ginge gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return false;
  }
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch, nichts geschrieben: ${safeFailureSummary(error)}`);
    return false;
  }
  try {
    await ports.pingRuntime();
  } catch (error) {
    io.err(
      `Abbruch, nichts geschrieben: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`,
    );
    return false;
  }
  return true;
}

// Reißt die Verbindung nach dem Anlegen ab, sieht der Betreiber die Tenant-ID nicht; ein zweiter Lauf legte ein Doppel
// an. Deshalb wird nie angelegt, wenn es ein Restaurant mit gleichem Namen und gleicher Zeitzone schon gibt. Die
// Meldung nennt nur Tenant-IDs, nie den Namen. true: Es gibt keines, anlegen.
async function noSameTenant(
  source: SourceArg,
  client: MaintenanceClient,
  tenant: CreateTenantInput,
  ports: OnboardPorts,
  io: OpsIo,
): Promise<boolean> {
  let same: readonly string[];
  try {
    same = await ports.findSameTenants(client, tenant);
  } catch (error) {
    io.err(
      `Abbruch, nichts angelegt: Die Suche nach einem Restaurant gleichen Namens scheiterte (${safeFailureSummary(error)}). Den Befehl erneut ausführen.`,
    );
    return false;
  }
  const [only, ...more] = same;
  if (only === undefined) return true;
  io.err(
    `Abbruch, nichts angelegt: Ein Restaurant mit diesem Namen und dieser Zeitzone gibt es schon (Tenant-ID ${same.join(', ')}). Ist es dieses, weiter mit: ${resumeCommand(source, more.length === 0 ? only : '<Tenant-ID>')}`,
  );
  return false;
}

// Das Restaurant, in das importiert wird: das aus `--tenant` nach dem Abgleich, sonst ein neu angelegtes.
// `undefined`: Abbruch, die Meldung steht schon auf stderr.
async function resolveTenant(
  source: SourceArg,
  existingTenantId: string | undefined,
  checked: Checked,
  env: Env,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<string | undefined> {
  if (existingTenantId !== undefined) {
    const same = await matchesExistingTenant(ports, existingTenantId, checked.tenant, io);
    return same ? existingTenantId : undefined;
  }
  const created = await createTenantOnce(ports, env, checked.tenant, deps, io, (client) =>
    noSameTenant(source, client, checked.tenant, ports, io),
  );
  if (created.ok) return created.tenantId;
  if (created.unclear) {
    // Ob es das Restaurant gibt, zeigt der Lauf mit `--tenant`, ohne ein zweites anzulegen.
    io.err(
      `Prüfen und weiter mit: ${resumeCommand(source, created.tenantId)} — nur wenn dieser Lauf meldet, dass es unter der Tenant-ID kein Restaurant gibt, wurde nichts angelegt; erst dann ohne --tenant neu starten.`,
    );
  }
  return undefined;
}

// `afterImport`: Die Einladung folgt im selben Lauf auf den Import; sonst steht sie für sich.
async function invite(
  source: SourceArg,
  tenantId: string,
  afterImport: boolean,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<number> {
  let invitation: CreateInvitationResult;
  try {
    invitation = await ports.createInvitation({ tenantId, purpose: 'owner_setup' }, deps);
  } catch (error) {
    // Ein Wurf sagt nicht, ob die Einladung entstanden ist: Sie kann gelten, ohne dass ihr Link je ankam.
    io.err(
      `${afterImport ? 'Karte importiert. ' : ''}Einladung: Ausgang unklar (${safeFailureSummary(error)}).${afterImport ? ' Den Befehl mit --apply nicht wiederholen.' : ''} Erneut versuchen mit: ${inviteCommand(source, tenantId)}`,
    );
    io.err(
      'Meldet der erneute Lauf owner_exists, gibt es einen Inhaber. Stammt seine Einladung aus dem Lauf eben, ist ihr Link verloren; sonst gilt der Link, der schon vorliegt.',
    );
    return 1;
  }
  if (invitation.ok) {
    io.out(`Einladungs-Link  ${invitationLink(invitation.token)}`);
    io.out(
      '  einmalig, gilt 7 Tage; an die Adresse des Servers anhaengen und von Hand weitergeben',
    );
    // Kein Personendatum; nur mit ihr lässt sich später ein neuer Link für denselben Inhaber ausstellen.
    io.out(`Nutzer-ID        ${invitation.user_id}`);
    io.out('  die des Inhabers; aufbewahren, nur mit ihr gibt es später einen neuen Link');
    return 0;
  }
  if (invitation.error === 'owner_exists') {
    io.err(
      `${afterImport ? 'Karte importiert, aber keine' : 'Keine'} zweite Einladung ausgestellt (owner_exists): Für dieses Restaurant gibt es schon einen Inhaber, auch wenn seine offene Einladung noch nicht eingelöst ist. Ein neuer Link für ihn braucht POST /invitations mit Betreiber-Schlüssel und seiner Nutzer-ID. Sie steht unter dem Link, wenn der Befehl ihn ausgegeben hat; kam der Link nie an, gibt es dafür noch keinen Befehl.`,
    );
    return 1;
  }
  // Eine Ablehnung des Kerns: Es ist sicher nichts entstanden.
  io.err(
    afterImport
      ? `Karte importiert, Einladung fehlgeschlagen (${invitation.error}); keine ausgestellt. Den Befehl mit --apply nicht wiederholen; die Einladung nachholen mit: ${inviteCommand(source, tenantId)}`
      : `Einladung fehlgeschlagen (${invitation.error}); keine ausgestellt, nichts geändert.`,
  );
  return 1;
}

// Nur die Einladung, für ein schon eingerichtetes Restaurant: `restaurant.csv` muss zu ihm passen, und seine Karte
// darf nicht mehr leer sein. Angelegt, importiert und an den Stammdaten geändert wird nichts.
async function inviteAlone(
  source: SourceArg,
  tenantId: string,
  files: Files,
  env: Env,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<number> {
  const checked = checkTenantSheet(files, io);
  if (checked === undefined) {
    io.out(`Nichts geändert. ${TENANT_SHEET} berichtigen und erneut versuchen.`);
    return 1;
  }
  if (checked.contact !== undefined) {
    io.out(
      'Hinweis: Adresse und Telefon aus restaurant.csv setzt dieser Lauf nicht; der Befehl setzt sie nur zusammen mit dem Import in eine leere Karte.',
    );
  }
  if (!(await runtimeReady(env, ports, io))) return 1;
  if (!(await matchesExistingTenant(ports, tenantId, checked.tenant, io))) return 1;

  let empty: boolean;
  try {
    empty = await ports.menuIsEmpty(tenantId);
  } catch (error) {
    io.err(
      `Ausgang unklar (${safeFailureSummary(error)}): Die Karte ließ sich nicht lesen. Keine Einladung ausgestellt; denselben Befehl erneut ausführen.`,
    );
    return 1;
  }
  if (empty) {
    io.err(
      `Abbruch: Die Karte dieses Restaurants ist leer, keine Einladung ausgestellt. Erst importieren: ${resumeCommand(source, tenantId)}`,
    );
    return 1;
  }
  return invite(source, tenantId, false, ports, deps, io);
}

// Nie ein Inhalt des Stroms: Er trägt Kundendaten.
const STREAM_MESSAGES: Readonly<Record<CustomerStreamProblem, string>> = {
  empty:
    'Abbruch: Auf stdin kam keine Zeile. Den Ordner mit „pnpm --silent onboard:pack --dir <Kunden-Ordner>“ packen und per Pipe übergeben. Nichts geändert.',
  too_large: `Abbruch: Die Zeile auf stdin ist größer als fünf Dateien zu je ${MAX_IMPORT_CSV_BYTES / 1024 / 1024} MB. Nichts geändert.`,
  no_input:
    'Abbruch: Binnen 30 s kam auf stdin kein Byte an; die Leitung fehlt wohl. Den Ordner mit „pnpm --silent onboard:pack --dir <Kunden-Ordner>“ packen und dessen Ausgabe per Leitung (Pipe) an diesen Befehl übergeben. Nichts geändert.',
  read_failed:
    'Abbruch: stdin brach ab, bevor die Zeile vollständig ankam (etwa weil die Verbindung riss). Nichts geändert; neu packen und erneut übergeben.',
  malformed:
    'Abbruch: Auf stdin steht keine unveränderte Zeile von „pnpm onboard:pack“ (genau eine Zeile, nur die fünf Dateinamen, Base64). Der Packer muss als „pnpm --silent onboard:pack“ laufen; ohne --silent schreibt pnpm Kopfzeilen mit in die Leitung. Neu packen und erneut übergeben. Nichts geändert.',
};

// `undefined`: Abbruch, die Meldung steht schon auf stderr.
async function readFolder(dir: string, ports: OnboardPorts, io: OpsIo): Promise<Files | undefined> {
  const folder = await ports.readFolder(dir);
  if (folder.kind === 'ok') return folder.files;
  io.err(
    'Abbruch: Der Kunden-Ordner aus --dir wurde nicht gefunden oder ist kein gewöhnlicher Ordner.',
  );
  return undefined;
}

async function readStream(ports: OnboardPorts, io: OpsIo): Promise<Files | undefined> {
  const stream = await ports.readStream();
  if (stream.kind === 'ok') return stream.files;
  io.err(STREAM_MESSAGES[stream.problem]);
  return undefined;
}

export async function runOnboard(
  argv: readonly string[],
  env: Env,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<number> {
  const args = parseOnboardArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) return reportWrongCall(args, io);
  const createdNow = args.tenantId === undefined;
  const source: SourceArg = 'stdin' in args ? '--stdin' : '--dir <Kunden-Ordner>';

  // Ohne Pipe wartete der Befehl stumm auf eine Eingabe von Hand.
  if ('stdin' in args && ports.stdinIsInteractive()) {
    io.err(
      'Aufruf falsch: --stdin liest den Ordner von stdin, aber es kommt nichts per Pipe. Den Ordner mit „pnpm --silent onboard:pack --dir <Kunden-Ordner>“ packen und dessen Ausgabe per Pipe übergeben.',
    );
    return 2;
  }
  const files =
    'stdin' in args ? await readStream(ports, io) : await readFolder(args.dir, ports, io);
  if (files === undefined) return 1;

  if (args.tenantId !== undefined && args.invite && !args.apply) {
    return inviteAlone(source, args.tenantId, files, env, ports, deps, io);
  }

  const checked = await checkFiles(files, io);
  if (checked === undefined) {
    io.out(
      createdNow
        ? 'Nichts angelegt. Dateien berichtigen und erneut prüfen.'
        : 'Nichts geändert. Dateien berichtigen und erneut prüfen.',
    );
    return 1;
  }
  if (!args.apply) {
    reportDryRun(checked, createdNow, io);
    return 0;
  }

  if (!(await runtimeReady(env, ports, io))) return 1;
  const tenantId = await resolveTenant(source, args.tenantId, checked, env, ports, deps, io);
  if (tenantId === undefined) return 1;

  let imported: ImportMenuResult;
  try {
    imported = await ports.importMenu(
      tenantId,
      checked.plan,
      deps,
      { apply: true, sourceSha256: checked.sourceSha256 },
      checked.contact,
    );
  } catch (error) {
    io.err(`Import-Ausgang unklar (${safeFailureSummary(error)}); Restaurant ${tenantId}.`);
    if (createdNow) {
      io.err(resume(source, tenantId));
      io.err(secondRun(source, tenantId));
    } else {
      io.err(
        `Den Befehl erneut ausführen. Meldet er menu_not_empty, ist die Karte nicht leer; ob sie vollständig ist, zeigt der Inhaber-Bereich. Gibt es noch keinen Inhaber, gibt die Einladung den Zugang: ${inviteCommand(source, tenantId)}`,
      );
    }
    return 1;
  }
  if (!imported.ok) {
    reportRefusedImport(source, imported, tenantId, createdNow, io);
    return 1;
  }
  io.out(`Karte importiert ${countsLine(imported.counts)}`);
  return args.invite ? invite(source, tenantId, true, ports, deps, io) : 0;
}
