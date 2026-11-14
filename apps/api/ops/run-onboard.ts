import {
  planMenuImport,
  planTenantImport,
  type ImportMenuOptions,
  type ImportMenuResult,
} from '@fluvo/core';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import {
  countMenuImport,
  IMPORT_ISSUE_TEXT,
  ImportSheetSchema,
  menuImportSourceSha256,
  TENANT_SHEET,
  TENANT_SHEET_ISSUE_TEXT,
  type CreateInvitationResult,
  type CreateTenantInput,
  type MenuImportCounts,
  type MenuImportFiles,
  type MenuImportPlan,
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
import { isTestEnvironment } from './local-database.js';
import {
  CUSTOMER_FILES,
  type CustomerFileName,
  type CustomerFolder,
} from './read-customer-folder.js';
import type { CreateTenantPorts } from './run-create-tenant.js';

// Ablauf von `pnpm onboard`, ohne Prozess-Seiteneffekte: Ordner, Datenbank, Kern-Befehle und Ausgabe kommen als
// Ports herein. Erst werden die Dateien geprüft, ganz ohne Datenbank; ohne `--apply` endet der Lauf dort. Mit
// `--apply` entsteht das Restaurant (Wartungsverbindung), dann die Karte (Laufzeitrolle, genau dieses Restaurant),
// zuletzt auf Wunsch die Einladung. Ist das Restaurant angelegt, steht seine Tenant-ID auf stdout, bevor etwas
// anderes scheitern kann, und jede spätere Fehlermeldung sagt, wie es ohne zweites Restaurant weitergeht.
//
// Mit `--tenant` geht die Karte in ein schon angelegtes Restaurant. Davor wird `restaurant.csv` mit dem Restaurant
// unter dieser ID verglichen: Eine vertippte ID soll nie Karte und Einladung in ein fremdes Restaurant lenken.
//
// Name des Restaurants, Ordnerpfad und Zelleninhalte gehen nie in eine Meldung (Zeitzone und Tagesgrenze der
// Zusammenfassung sind geprüfte, personenfreie Werte); der Link nur in die Erfolgszeile.

type Env = Readonly<Record<string, string | undefined>>;

export interface OnboardPorts extends CreateTenantPorts {
  readFolder(dir: string): Promise<CustomerFolder>;
  // Liest als Laufzeitrolle das Restaurant unter dieser ID; `undefined`, wenn es dort keines gibt. Ein Lesefehler
  // wird geworfen und nie als „gibt es nicht" gedeutet.
  readTenant(tenantId: string): Promise<TenantIdentity | undefined>;
  // Importiert unter der Laufzeitrolle in genau dieses Restaurant.
  importMenu(
    tenantId: string,
    plan: MenuImportPlan,
    deps: OpsDeps,
    options: ImportMenuOptions,
  ): Promise<ImportMenuResult>;
}

type Files = Extract<CustomerFolder, { kind: 'ok' }>['files'];

interface Checked {
  readonly tenant: CreateTenantInput;
  readonly plan: MenuImportPlan;
  readonly sourceSha256: string;
}

const UNREADABLE =
  'Die Datei lässt sich nicht lesen (kein Zugriff, eine symbolische Verknüpfung, oder es ist keine Datei).';
const INVITE_LATER = 'über POST /invitations mit Betreiber-Schlüssel';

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
function blockedFiles(files: Files): string[] {
  return CUSTOMER_FILES.flatMap((name) => {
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

// Prüft die Dateien ohne Datenbank und schreibt Fehler und Hinweise auf stdout. `undefined`: Es gab Fehler.
async function checkFiles(files: Files, io: OpsIo): Promise<Checked | undefined> {
  const blocked = blockedFiles(files);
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
    plan: menu.plan,
    sourceSha256: await menuImportSourceSha256(menuFiles),
  };
}

// Der Aufruf, der die Karte in das schon angelegte Restaurant nachholt. Der Ordner wird nicht genannt: Sein Pfad
// kann den Namen des Kunden tragen.
function resumeCommand(tenantId: string): string {
  return `${ONBOARD_COMMAND} --dir <Kunden-Ordner> --tenant ${tenantId} --apply [--invite]`;
}

// Wie es nach einem angelegten Restaurant ohne Karte weitergeht.
function resume(tenantId: string): string {
  return `Befehl nicht ohne --tenant wiederholen, sonst entsteht ein zweites Restaurant. Nachholen mit: ${resumeCommand(tenantId)}`;
}

// Ein Import ist eine einzige Transaktion: Ein zweiter Lauf importiert entweder, oder er meldet eine gefüllte Karte.
// Bei einem eben angelegten Restaurant hat noch niemand sonst Zugang; dann ging der erste Import durch.
const SECOND_RUN = `Meldet der zweite Lauf menu_not_empty, ist die Karte schon vollständig importiert; die Einladung dann ${INVITE_LATER} nachholen.`;

function reportRefusedImport(
  result: Extract<ImportMenuResult, { ok: false }>,
  tenantId: string,
  createdNow: boolean,
  io: OpsIo,
): void {
  if ('source' in result) {
    const where = `${result.source.sheet} Zeile ${result.source.row}, Grund ${result.error}`;
    if (createdNow) {
      io.err(`Karte nicht importiert: ${where}. Die Karte ist leer geblieben.`);
      io.err(`Restaurant ${tenantId} ist angelegt. Dateien berichtigen. ${resume(tenantId)}`);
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
    io.err(`Restaurant ${tenantId} ist angelegt. ${resume(tenantId)}`);
    return;
  }
  io.err(
    result.error === 'menu_not_empty'
      ? `Karte nicht importiert (menu_not_empty): Die Karte dieses Restaurants ist nicht leer. Nichts geändert. Ist sie schon vollständig und fehlt nur die Einladung: ${INVITE_LATER} nachholen.`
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
  if (args.error === 'remote_host') {
    io.err(
      'Abbruch: Das Skript arbeitet nur gegen eine Datenbank auf diesem Rechner (PGHOST lokal).',
    );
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
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Import liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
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

// Das Restaurant, in das importiert wird: das aus `--tenant` nach dem Abgleich, sonst ein neu angelegtes.
// `undefined`: Abbruch, die Meldung steht schon auf stderr.
async function resolveTenant(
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
  const created = await createTenantOnce(ports, env, checked.tenant, deps, io);
  if (created.ok) return created.tenantId;
  if (created.unclear) {
    // Ob es das Restaurant gibt, zeigt der Lauf mit `--tenant`, ohne ein zweites anzulegen.
    io.err(
      `Prüfen und weiter mit: ${resumeCommand(created.tenantId)} — nur wenn dieser Lauf meldet, dass es unter der Tenant-ID kein Restaurant gibt, wurde nichts angelegt; erst dann ohne --tenant neu starten.`,
    );
  }
  return undefined;
}

async function invite(
  tenantId: string,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<number> {
  const catchUp = (reason: string): string =>
    `Karte importiert, Einladung fehlgeschlagen (${reason}) – ${INVITE_LATER} für Tenant-ID ${tenantId} nachholen; den Befehl nicht wiederholen.`;
  let invitation: CreateInvitationResult;
  try {
    invitation = await ports.createInvitation({ tenantId, purpose: 'owner_setup' }, deps);
  } catch (error) {
    io.err(catchUp(safeFailureSummary(error)));
    return 1;
  }
  if (!invitation.ok) {
    io.err(catchUp(invitation.error));
    return 1;
  }
  io.out(`Einladungs-Link  ${invitationLink(invitation.token)}`);
  io.out('  einmalig, gilt 7 Tage; an die Adresse des Servers anhaengen und von Hand weitergeben');
  return 0;
}

export async function runOnboard(
  argv: readonly string[],
  env: Env,
  ports: OnboardPorts,
  deps: OpsDeps,
  io: OpsIo,
): Promise<number> {
  const args = parseOnboardArgs(argv, { PGHOST: env['PGHOST'] });
  if (!args.ok) return reportWrongCall(args, io);
  const createdNow = args.tenantId === undefined;

  const folder = await ports.readFolder(args.dir);
  if (folder.kind === 'dir_missing') {
    io.err(
      'Abbruch: Der Kunden-Ordner aus --dir wurde nicht gefunden oder ist kein gewöhnlicher Ordner.',
    );
    return 1;
  }

  const checked = await checkFiles(folder.files, io);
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
  const tenantId = await resolveTenant(args.tenantId, checked, env, ports, deps, io);
  if (tenantId === undefined) return 1;

  let imported: ImportMenuResult;
  try {
    imported = await ports.importMenu(tenantId, checked.plan, deps, {
      apply: true,
      sourceSha256: checked.sourceSha256,
    });
  } catch (error) {
    io.err(`Import-Ausgang unklar (${safeFailureSummary(error)}); Restaurant ${tenantId}.`);
    io.err(
      createdNow
        ? `${resume(tenantId)} ${SECOND_RUN}`
        : `Den Befehl erneut ausführen. Meldet er menu_not_empty, ist die Karte nicht mehr leer; dann im Inhaber-Bereich prüfen, ob sie vollständig ist.`,
    );
    return 1;
  }
  if (!imported.ok) {
    reportRefusedImport(imported, tenantId, createdNow, io);
    return 1;
  }
  io.out(`Karte importiert ${countsLine(imported.counts)}`);
  return args.invite ? invite(tenantId, ports, deps, io) : 0;
}
