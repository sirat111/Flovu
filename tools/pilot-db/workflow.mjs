// Abläufe von `pnpm db:backup` und `pnpm db:restore-check`. `ctx.run` startet die Docker-Aufrufe
// (run.mjs, in Tests ein Ersatz), `ctx.now` ist die Uhr, `ctx.print`/`ctx.printError` die Ausgabe,
// `ctx.onInterrupt(handler)` meldet eine Aufräumarbeit für Strg+C oder ein geschlossenes Fenster an
// (Rückgabe: wieder abmelden).
// Ausgegeben werden nur Datenbank-, Rollen- und Dateinamen, Zahlen und gekürzte Fehlerzeilen — nie
// Datenwerte, nie etwas aus der Umgebung außer diesen Namen.
import { createReadStream, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { link, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Abort,
  CREATE_RESTORE_DATABASE_SQL,
  DROP_RESTORE_DATABASE_SQL,
  GRANT_RESTORE_DATABASE_SQL,
  LIST_DATABASES_SQL,
  MIGRATION_STATE_SQL,
  ORDER_EVENTS_PRIVILEGES,
  TENANTS_COLUMN_PRIVILEGES,
  TENANTS_PRIVILEGES,
  OWNERSHIP_SQL,
  RESTORE_PREFIX,
  SECURITY_CATALOGUE_SQL,
  TENANT_CONTEXT_PROBE_SQL,
  backupFileName,
  checkBackupDir,
  checkPilotEnvironment,
  createBackupFile,
  dropRestoreDatabaseCommand,
  manualDropInstruction,
  parseSecurityCatalogue,
  pgDumpCommand,
  pgRestoreCommand,
  pgRestoreListCommand,
  pgRestoreReadAllCommand,
  psqlCommand,
  resolveRestoreFile,
  restoreTargetName,
  summarizeToolError,
} from './pilot-db.mjs';

const CLOUD_ROOT_VARIABLES = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'];
const SAME_SECOND =
  'Abbruch: Für diese Sekunde gibt es schon eine Sicherung — in einer Sekunde noch einmal starten.';
const LEFTOVER_NAME = /^fluvo_pilot_restore_[a-z0-9_]+$/;

function kind(p) {
  try {
    return statSync(p).isDirectory() ? 'directory' : 'file';
  } catch {
    // Nicht vorhanden oder nicht lesbar: beides heißt hier „nicht nutzbar“.
    return 'missing';
  }
}

function realpathOrSelf(p) {
  try {
    return realpathSync.native(p);
  } catch {
    // Ein Cloud-Ordner, den es nicht gibt, wird mit dem angegebenen Pfad verglichen.
    return p;
  }
}

const hasGitAt = (dir) => existsSync(join(dir, '.git'));

function backupDir(ctx) {
  const cloudRoots = CLOUD_ROOT_VARIABLES.map((name) => ctx.env[name])
    .filter((value) => typeof value === 'string' && value !== '')
    .map(realpathOrSelf);
  const result = checkBackupDir(ctx.env.FLOVU_BACKUP_DIR, {
    repoRoot: ctx.repoRoot,
    platform: process.platform,
    kind,
    realpath: (p) => realpathSync.native(p),
    hasGitAt,
    cloudRoots,
    systemDrive: ctx.env.SystemDrive,
  });
  if (!result.ok) throw new Abort(result.reason);
  return result.dir;
}

function requirePilot(env) {
  const result = checkPilotEnvironment(env);
  if (!result.ok) throw new Abort(result.reason);
}

function requiredName(env, name) {
  const value = env[name];
  if (value === undefined || value === '') throw new Abort(`Abbruch: ${name} ist nicht gesetzt.`);
  return value;
}

function failWith(ctx, step, result) {
  const summary = summarizeToolError(result.stderr);
  if (summary !== '') ctx.printError(summary);
  return new Abort(`Abbruch: ${step} ist fehlgeschlagen (Exit-Code ${result.code}).`);
}

const describeError = (error) => error?.code ?? error?.name ?? 'unbekannt';
const onInterrupt = (ctx, handler) =>
  ctx.onInterrupt === undefined ? () => {} : ctx.onInterrupt(handler);

export async function backup(ctx) {
  requirePilot(ctx.env);
  const database = requiredName(ctx.env, 'PGDATABASE');
  const dir = backupDir(ctx);
  const file = join(dir, backupFileName(database, ctx.now()));
  // Geschrieben wird in eine Zwischendatei; den Endnamen bekommt sie erst, wenn sie ganz zurückgelesen
  // ist. Eine abgebrochene Sicherung sieht so nie wie eine fertige aus.
  const partial = `${file}.partial`;
  if (existsSync(file)) throw new Abort(SAME_SECOND);

  let handle;
  try {
    handle = await createBackupFile(partial);
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Abort(SAME_SECOND);
    throw error;
  }

  // Der Stream schließt die Datei selbst; `flush` schreibt sie vorher auf die Platte.
  const output = handle.createWriteStream({ flush: true });
  let writeError;
  output.on('error', (error) => {
    writeError = error;
  });
  const closed = new Promise((resolve) =>
    output.closed ? resolve() : output.once('close', resolve),
  );
  const removePartial = async () => {
    if (!output.closed) output.destroy();
    await closed;
    await rm(partial, { force: true }).catch((error) => {
      ctx.printError(
        `Hinweis: ${partial} ließ sich nicht löschen (${describeError(error)}) — bitte von Hand löschen.`,
      );
    });
  };
  let interrupted = false;
  const unregister = onInterrupt(ctx, async () => {
    interrupted = true;
    await removePartial();
  });
  // Vor jedem Schritt — und bevor ein Lese-Stream die Zwischendatei öffnet — prüfen, ob abgebrochen wurde.
  const stillRunning = () => {
    if (interrupted)
      throw new Abort('Abbruch: unterbrochen — die unfertige Sicherung ist gelöscht.');
  };
  const readPartial = () => {
    stillRunning();
    return createReadStream(partial);
  };

  let complete = false;
  try {
    stillRunning();
    const dump = await ctx.run(pgDumpCommand(database), { output });
    await closed;
    if (writeError !== undefined) {
      throw new Abort(
        `Abbruch: Die Sicherungsdatei ließ sich nicht sicher schreiben (${describeError(writeError)}).`,
      );
    }
    if (dump.code !== 0) throw failWith(ctx, 'pg_dump', dump);

    const list = await ctx.run(pgRestoreListCommand(), { input: readPartial() });
    if (list.code !== 0) throw failWith(ctx, 'Prüfung mit pg_restore --list', list);
    const entries = list.stdout.split('\n').filter((line) => /^\d+;/.test(line));
    const tables = entries.filter((line) => line.includes(' TABLE DATA ')).length;
    if (tables === 0) throw new Abort('Abbruch: Die Sicherung enthält keine Tabellendaten.');

    const readAll = await ctx.run(pgRestoreReadAllCommand(), { input: readPartial() });
    if (readAll.code !== 0) throw failWith(ctx, 'Lesen der ganzen Sicherung', readAll);
    stillRunning();

    // `link` legt den Endnamen an und scheitert, wenn es ihn schon gibt — anders als `rename`, das unter
    // Windows überschreiben kann. Erst danach verschwindet der Zwischenname.
    try {
      await link(partial, file);
    } catch (error) {
      if (error?.code === 'EEXIST') throw new Abort(SAME_SECOND);
      throw new Abort(
        `Abbruch: Der Endname ließ sich nicht anlegen (${describeError(error)}). Unterstützt der Datenträger keine festen Verknüpfungen (z. B. exFAT), einen Ordner auf dem Systemlaufwerk nehmen.`,
      );
    }
    complete = true;
    await unlink(partial).catch((error) => {
      ctx.printError(
        `Hinweis: ${partial} ließ sich nicht löschen (${describeError(error)}) — bitte von Hand löschen.`,
      );
    });
    ctx.print(`Gesichert: ${file}`);
    ctx.print(
      `  ${statSync(file).size} Bytes, ${entries.length} Einträge, davon ${tables} Tabellen mit Daten; ganz zurückgelesen.`,
    );
  } finally {
    unregister();
    // Eine unvollständige Sicherung darf nicht liegen bleiben. Gelöscht wird nur die Zwischendatei,
    // die dieser Lauf selbst angelegt hat — nie eine fertige Sicherung.
    if (!complete) await removePartial();
  }
}

// Datenbanken im Container; `undefined`, wenn die Liste nicht zu bekommen war.
async function listDatabases(ctx) {
  const result = await ctx.run(psqlCommand({ user: 'postgres', database: 'postgres' }), {
    input: LIST_DATABASES_SQL,
  });
  if (result.code !== 0) {
    ctx.printError('Hinweis: Die Liste der Datenbanken ließ sich nicht abfragen.');
    return undefined;
  }
  return result.stdout
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

// Kopien früherer Läufe (abgebrochen, Fenster zu) enthalten echte Daten. Sie werden laut gemeldet,
// aber nicht automatisch gelöscht: Ob eine davon gerade in Betrieb ist, weiß nur der Mensch. Die
// laufende Datenbank (PGDATABASE) ist nie ein Rest, auch wenn sie das Präfix trägt.
function reportLeftovers(ctx, names, { ownTarget, source }) {
  for (const name of names ?? []) {
    if (!name.startsWith(RESTORE_PREFIX) || name === ownTarget) continue;
    if (name === source) {
      ctx.printError(
        `Hinweis: ${name} ist in Betrieb (PGDATABASE) — keine liegen gebliebene Kopie, nicht löschen.`,
      );
      continue;
    }
    if (!LEFTOVER_NAME.test(name)) {
      ctx.printError(
        `ACHTUNG: Liegen gebliebene Kopie mit echten Daten (ungewöhnlicher Name): ${name}`,
      );
      continue;
    }
    ctx.printError(`ACHTUNG: Liegen gebliebene Kopie ${name} mit echten Daten. Von Hand löschen:`);
    ctx.printError(`  ${manualDropInstruction(name)}`);
  }
}

// Verwirft die eigene Kopie. Gibt bei Misserfolg einen Abbruch mit Löschanweisung zurück, wirft nie.
async function dropDatabase(ctx, target) {
  const failed = new Abort(
    `Abbruch: Die Kopie ${target} ließ sich nicht verwerfen — sie enthält echte Daten, bitte von Hand löschen: ${manualDropInstruction(target)}`,
  );
  try {
    const dropped = await ctx.run(dropRestoreDatabaseCommand(target), {
      input: DROP_RESTORE_DATABASE_SQL,
    });
    if (dropped.code === 0) return undefined;
    const summary = summarizeToolError(dropped.stderr);
    if (summary !== '') ctx.printError(summary);
    return failed;
  } catch {
    // Der Grund (z. B. Docker nicht erreichbar) ändert nichts an der Anweisung: von Hand löschen.
    return failed;
  }
}

async function compareWithSource(ctx, { source, target, sourceExists }) {
  const skip = (reason) => {
    ctx.printError(
      `Hinweis: Vergleich mit ${source} übersprungen — ${reason}. Die übrigen Prüfungen gelten.`,
    );
  };
  if (sourceExists === false) return skip(`${source} gibt es nicht`);
  const stateOf = async (database) => {
    const result = await ctx.run(psqlCommand({ user: 'postgres', database }), {
      input: MIGRATION_STATE_SQL,
    });
    return { result, state: result.code === 0 ? result.stdout.trim() : undefined };
  };
  const sourceState = await stateOf(source);
  if (sourceState.state === undefined)
    return skip(`der Migrationsstand von ${source} ist nicht lesbar`);
  const targetState = await stateOf(target);
  if (targetState.state === undefined)
    throw failWith(ctx, 'Migrationsstand der Kopie', targetState.result);
  if (sourceState.state !== targetState.state)
    return skip(`${source} hat einen anderen Migrationsstand als die Sicherung`);

  const ownership = async (database) => {
    const result = await ctx.run(psqlCommand({ user: 'postgres', database }), {
      input: OWNERSHIP_SQL,
    });
    if (result.code !== 0) throw failWith(ctx, `Besitz-Abfrage in ${database}`, result);
    const lines = result.stdout.split(/\r?\n/).filter((line) => line !== '');
    if (lines.length === 0)
      throw new Abort(`Abbruch: Die Besitz-Abfrage in ${database} lieferte nichts.`);
    return lines;
  };
  const before = await ownership(source);
  const after = await ownership(target);
  const differing = [
    ...new Set(
      [
        ...before.filter((l) => !after.includes(l)),
        ...after.filter((l) => !before.includes(l)),
      ].map((line) => line.split('|')[0]),
    ),
  ];
  if (differing.length > 0) {
    throw new Abort(`Abbruch: Besitzer, Rechte oder Policies weichen ab: ${differing.join(', ')}.`);
  }
  ctx.print(
    `  Besitzer, Rechte und Policies aller Objekte gleich wie in ${source} (${after.length} Einträge).`,
  );
  return undefined;
}

async function restoreAndCheck(ctx, { file, source, target, appUser, migratorUser, sourceExists }) {
  const granted = await ctx.run(
    psqlCommand({
      user: 'postgres',
      database: 'postgres',
      variables: { target, app_user: appUser, migrator_user: migratorUser },
    }),
    { input: GRANT_RESTORE_DATABASE_SQL },
  );
  if (granted.code !== 0) throw failWith(ctx, 'Rechte der Ziel-Datenbank', granted);

  const restored = await ctx.run(pgRestoreCommand(target), { input: createReadStream(file) });
  if (restored.code !== 0) throw failWith(ctx, 'pg_restore', restored);
  ctx.print('  Zurückgespielt.');

  const catalogue = await ctx.run(psqlCommand({ user: appUser, database: target }), {
    input: SECURITY_CATALOGUE_SQL,
  });
  if (catalogue.code !== 0) throw failWith(ctx, 'Prüfung der Zeilen-Sicherheit', catalogue);
  const found = parseSecurityCatalogue(catalogue.stdout);
  if (found.total === 0)
    throw new Abort('Abbruch: Die zurückgespielte Datenbank enthält keine fluvo-Tabellen.');
  if (found.unsealed > 0) {
    throw new Abort(`Abbruch: Ohne FORCE ROW LEVEL SECURITY: ${found.unsealedNames.join(', ')}.`);
  }
  if (found.privileged)
    throw new Abort(
      `Abbruch: ${appUser} hat Sonderrechte (Superuser oder an der Mandantentrennung vorbei).`,
    );
  if (found.superuserOwned > 0) {
    throw new Abort(
      `Abbruch: ${found.superuserOwned} Objekte gehören einem Superuser statt dem Eigentümer.`,
    );
  }
  if (found.appOwned > 0) throw new Abort(`Abbruch: ${appUser} besitzt ${found.appOwned} Objekte.`);
  if (found.orderEventsPrivileges !== ORDER_EVENTS_PRIVILEGES) {
    throw new Abort(
      `Abbruch: ${appUser} darf auf order_events „${found.orderEventsPrivileges}“ statt nur ${ORDER_EVENTS_PRIVILEGES}.`,
    );
  }
  if (found.orderEventsColumnPrivileges !== '') {
    throw new Abort(
      `Abbruch: ${appUser} hat auf einzelnen Spalten von order_events „${found.orderEventsColumnPrivileges}“.`,
    );
  }
  if (
    found.tenantsPrivileges !== TENANTS_PRIVILEGES ||
    found.tenantsColumnPrivileges !== TENANTS_COLUMN_PRIVILEGES
  ) {
    throw new Abort(
      `Abbruch: ${appUser} darf auf tenants „${found.tenantsPrivileges}“ und auf Spalten „${found.tenantsColumnPrivileges}“ statt nur ${TENANTS_PRIVILEGES} und ${TENANTS_COLUMN_PRIVILEGES}.`,
    );
  }
  ctx.print(
    `  Zeilen-Sicherheit an allen ${found.total} Tabellen erzwungen, ${appUser} ohne Sonderrechte und ohne Besitz, order_events nur lesen und anfügen.`,
  );

  const probe = await ctx.run(psqlCommand({ user: appUser, database: target }), {
    input: TENANT_CONTEXT_PROBE_SQL,
  });
  if (probe.code !== 0 || !probe.stderr.includes('tenant_context_required')) {
    throw failWith(
      ctx,
      `Lesen ohne Restaurant-Kontext als ${appUser} (erwartet: Fehler 42704)`,
      probe,
    );
  }
  ctx.print(`  Lesen ohne Restaurant-Kontext als ${appUser} scheitert wie erwartet (42704).`);

  await compareWithSource(ctx, { source, target, sourceExists });
}

function backupEntries(dir) {
  return readdirSync(dir, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    kind: entry.isSymbolicLink() ? 'symlink' : entry.isFile() ? 'file' : 'other',
  }));
}

export async function restoreCheck(ctx, args) {
  const keep = args.includes('--keep');
  const rest = args.filter((arg) => arg !== '--keep');
  if (rest.length > 1) throw new Abort('Abbruch: Höchstens ein Dateiname und --keep.');
  requirePilot(ctx.env);
  const source = requiredName(ctx.env, 'PGDATABASE');
  const appUser = requiredName(ctx.env, 'FLOVU_APP_USER');
  const migratorUser = requiredName(ctx.env, 'FLOVU_MIGRATOR_USER');
  const dir = backupDir(ctx);
  const chosen = resolveRestoreFile(rest[0], {
    database: source,
    entries: backupEntries(dir),
    now: ctx.now(),
  });
  if (!chosen.ok) throw new Abort(chosen.reason);
  const file = join(dir, chosen.name);
  const target = restoreTargetName(ctx.now());
  if (target === source) throw new Abort('Abbruch: Die laufende Datenbank wird nie überschrieben.');

  ctx.print(`Sicherung: ${file}`);
  ctx.print(
    `Ziel:      neue Datenbank ${target} (die laufende Datenbank ${source} bleibt unberührt)`,
  );

  let dropping;
  const dropOwn = () => {
    dropping ??= dropDatabase(ctx, target);
    return dropping;
  };
  // Der Aufräumer für Strg+C steht schon vor dem Anlegen. Kommt der Abbruch, während CREATE DATABASE
  // läuft, wartet er dessen Ausgang ab und verwirft nur eine Datenbank, deren Anlegen gemeldet wurde.
  let creation = Promise.resolve(false);
  let interrupted = false;
  const unregister = onInterrupt(ctx, async () => {
    interrupted = true;
    if (!(await creation)) {
      ctx.printError('Unterbrochen — es wurde keine Kopie angelegt.');
      return;
    }
    const failure = await dropOwn();
    ctx.printError(
      failure === undefined ? `Unterbrochen — die Kopie ${target} ist verworfen.` : failure.message,
    );
  });
  // Nach einer Unterbrechung fasst der Ablauf die (verworfene) Kopie nicht mehr an.
  const guarded = {
    ...ctx,
    run: (command, options) => {
      if (interrupted)
        throw new Abort(`Abbruch: unterbrochen — die Kopie ${target} ist verworfen.`);
      return ctx.run(command, options);
    },
  };

  let failure;
  let createdOwn = false;
  try {
    const before = await listDatabases(guarded);
    reportLeftovers(ctx, before, { ownTarget: target, source });

    // Nur wenn dieser Schritt gelingt, gehört die Ziel-Datenbank diesem Lauf — dann wird sie am Ende
    // verworfen, auch nach einem Fehlschlag. Eine schon vorhandene Datenbank fasst der Lauf nie an.
    let reportCreation = () => {};
    creation = new Promise((resolve) => {
      reportCreation = resolve;
    });
    let created;
    try {
      created = await guarded.run(
        psqlCommand({
          user: 'postgres',
          database: 'postgres',
          variables: { target, migrator_user: migratorUser },
        }),
        { input: CREATE_RESTORE_DATABASE_SQL },
      );
    } finally {
      reportCreation(created?.code === 0);
    }
    if (created.code !== 0) throw failWith(ctx, 'Anlegen der Ziel-Datenbank', created);
    createdOwn = true;

    await restoreAndCheck(guarded, {
      file,
      source,
      target,
      appUser,
      migratorUser,
      sourceExists: before === undefined ? undefined : before.includes(source),
    });
  } catch (error) {
    failure = error;
  }
  unregister();

  // Behalten wird nur eine Kopie, die die Prüfung bestanden hat; eine durchgefallene ist nutzlos und
  // enthält trotzdem echte Daten.
  const kept = keep && failure === undefined && !interrupted;
  const dropFailure = createdOwn && !kept ? await dropOwn() : undefined;
  reportLeftovers(ctx, await listDatabases(ctx), { ownTarget: target, source });

  if (failure !== undefined) {
    if (dropFailure !== undefined) ctx.printError(dropFailure.message);
    throw failure;
  }
  if (dropFailure !== undefined) throw dropFailure;
  if (kept) {
    ctx.print(`Prüfung bestanden. Die Kopie ${target} bleibt bestehen (--keep).`);
    ctx.printError(
      `ACHTUNG: Die Kopie ${target} enthält echte Daten. Sobald sie nicht mehr gebraucht wird, von Hand löschen:`,
    );
    ctx.printError(`  ${manualDropInstruction(target)}`);
    return;
  }
  ctx.print(`Prüfung bestanden. Die Kopie ${target} ist wieder verworfen.`);
}
