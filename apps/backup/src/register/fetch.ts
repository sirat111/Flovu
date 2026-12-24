// Holen des Löschregisters im Ernstfall (ADR 0066 Abschnitt 7), nach dem Rückspielen und vor dem Start: alle
// Register-Objekte vom zweiten Ort in den Ordner `deletion-register/` im Sicherungsordner, verschlüsselt, wie sie
// sind. Der Lese-Zugang kommt nur über stdin, wie bei `fetch`; der Zugang des Servers liest nie. Jedes Objekt landet
// erst unter seinem Namen, wenn Prüfsumme und Länge stimmen (gleicher Weg wie bei den Sicherungen). Was schon da ist,
// bleibt: Ein zweiter Lauf holt nur Neues. stdout trägt nur die Zahl der Objekte im Ordner; Meldungen gehen über `log`.
//
// Mit `before` (nach einem Einbruch, Nachtrag 2026-12-24) nur, was der Speicher vor diesem Zeitpunkt abgelegt hat. Allein
// seine eigene Zeit zählt: Die Zeit im Eintrag, die Nummer im Namen und das Sperr-Datum setzt der Server und mit ihm, wer
// ihn übernommen hat. Danach liegt im Ordner genau diese Auswahl, auch wenn vorher ein Lauf ohne Grenze dort war.
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { readCredentials, store, writeLine, type FetchReason } from '../fetch.ts';
import type { Log } from '../log.ts';
import type { BackupReader, ReadCredentials, StoredObject } from '../storage/storage.ts';
import { isRegisterObjectName } from './entry.ts';

export const REGISTER_LOCAL_FOLDER = 'deletion-register';
// Ein Register-Objekt ist eine verschlossene Zeile, wenige hundert Bytes. Was viel größer ist, ist keins und kommt
// nicht auf die Platte.
const MAX_OBJECT_BYTES = 64 * 1024;

// `stored_at_missing`: Der Speicher nennt zu einem Eintrag keine Zeit; ohne sie ist die Grenze nicht prüfbar.
// `replaced_meanwhile`: Zwischen Auflisten und Holen kam unter demselben Namen eine neue Fassung an.
export type RegisterFetchReason = FetchReason | 'stored_at_missing' | 'replaced_meanwhile';
// `excluded` nur mit Grenze: wie viele Einträge ab dem Zeitpunkt draußen blieben.
export type RegisterFetchResult =
  | { ok: true; listed: number; fetched: number; excluded?: number }
  | { ok: false; reason: RegisterFetchReason };

function endedBy(signal: AbortSignal): 'aborted' | 'timed_out' {
  const reason: unknown = signal.reason;
  return reason instanceof DOMException && reason.name === 'TimeoutError' ? 'timed_out' : 'aborted';
}

// Räumt jeden Register-Eintrag aus dem Ordner, der nicht zur Auswahl gehört; Zahl der entfernten, `undefined` beim
// Scheitern (der Systemfehler nennt den Pfad und bleibt außen vor).
async function removeOthers(
  folder: string,
  keep: ReadonlySet<string>,
): Promise<number | undefined> {
  try {
    const others = (await readdir(folder)).filter(
      (name) => isRegisterObjectName(name) && !keep.has(name),
    );
    for (const name of others) await rm(join(folder, name), { force: true });
    return others.length;
  } catch {
    return undefined;
  }
}

// Liegt die Ablage vor der Grenze? Ohne Grenze immer; ohne Zeit des Speichers ist es nicht belegt.
function timing(
  storedAt: Date | undefined,
  before: Date | undefined,
): 'early' | 'late' | 'unknown' {
  if (before === undefined) return 'early';
  if (storedAt === undefined) return 'unknown';
  return storedAt < before ? 'early' : 'late';
}

type Selection =
  | { ok: true; names: string[]; excluded: string[] }
  | { ok: false; reason: 'stored_at_missing'; name: string };

// Nur Register-Namen; alles andere im Speicher erscheint nirgends. Ohne Grenze alle, mit Grenze nach der Zeit des
// Speichers. Fehlt sie bei einem einzigen, gibt es keine Auswahl: Weder Mitnehmen noch Weglassen wäre belegt.
function select(objects: readonly StoredObject[], before: Date | undefined): Selection {
  const names: string[] = [];
  const excluded: string[] = [];
  for (const { name, storedAt } of objects) {
    if (!isRegisterObjectName(name)) continue;
    const when = timing(storedAt, before);
    if (when === 'unknown') return { ok: false, reason: 'stored_at_missing', name };
    (when === 'late' ? excluded : names).push(name);
  }
  return { ok: true, names: names.sort(), excluded };
}

// Ausgeschlossene mit kleinerer Nummer als ein aufgenommener (Namen sortieren wie die Nummer). Das kann harmlos sein (zwei
// Löschungen fast gleichzeitig, Nummern nach einem früheren Rückspielen erneut vergeben). Es kann aber auch eine echte
// ältere Löschung sein, die jemand noch einmal abgelegt hat und die deshalb jetzt fehlt: eigens gezählt, nie still.
function outOfOrder(names: readonly string[], excluded: readonly string[]): number {
  const last = names.at(-1);
  return last === undefined ? 0 : excluded.filter((name) => name < last).length;
}

export async function runRegisterFetch(o: {
  before?: Date;
  dir: string;
  stdin: Readable;
  stdout: Writable;
  log: Log;
  openReader: (credentials: ReadCredentials) => BackupReader;
  signal?: AbortSignal;
}): Promise<RegisterFetchResult> {
  const fail = (reason: RegisterFetchReason, name?: string): RegisterFetchResult => {
    o.log('register_fetch_failed', { reason, ...(name === undefined ? {} : { name }) });
    return { ok: false, reason };
  };
  const stopped = (): FetchReason | undefined =>
    o.signal?.aborted === true ? endedBy(o.signal) : undefined;

  const credentials = await readCredentials(o.stdin, o.signal);
  if (!credentials.ok) return fail(credentials.reason);
  const folder = join(o.dir, REGISTER_LOCAL_FOLDER);
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
  } catch {
    // Der Systemfehler nennt den Pfad; der Grund genügt.
    return fail('write_failed');
  }
  const { before } = o;
  const reader = o.openReader(credentials.value);
  try {
    const listed = await reader.listStored(o.signal);
    if (!listed.ok) return fail(stopped() ?? listed.reason);
    const selection = select(listed.objects, before);
    if (!selection.ok) return fail(selection.reason, selection.name);
    const { names, excluded } = selection;
    // Vor dem Holen: Bricht der Lauf danach ab, liegt trotzdem kein ausgeschlossener Eintrag mehr da.
    const removed = before === undefined ? 0 : await removeOthers(folder, new Set(names));
    if (removed === undefined) return fail('write_failed');
    const present = new Set(await readdir(folder));
    let fetched = 0;
    for (const name of names) {
      if (present.has(name)) continue;
      const early = stopped();
      if (early !== undefined) return fail(early);
      const opened = await reader.open(name, o.signal);
      if (!opened.ok) return fail(stopped() ?? opened.reason, name);
      const when = timing(opened.storedAt, before);
      if (when !== 'early') {
        opened.body.destroy();
        return fail(when === 'unknown' ? 'stored_at_missing' : 'replaced_meanwhile', name);
      }
      if (opened.bytes !== undefined && opened.bytes > MAX_OBJECT_BYTES) {
        opened.body.destroy();
        return fail('size_mismatch', name);
      }
      const stored = await store({ dir: folder, name, opened, log: o.log, signal: o.signal });
      if (!stored.ok) return fail(stored.reason, name);
      fetched += 1;
    }
    const total = (await readdir(folder)).filter(isRegisterObjectName).length;
    if (!(await writeLine(o.stdout, `${total}\n`))) return fail('output_failed');
    const counts = { listed: names.length + excluded.length, fetched, total };
    if (before === undefined) {
      o.log('register_fetch_succeeded', counts);
      return { ok: true, listed: counts.listed, fetched };
    }
    o.log('register_fetch_succeeded', {
      ...counts,
      before: before.toISOString(),
      excluded: excluded.length,
      excluded_out_of_order: outOfOrder(names, excluded),
      removed,
    });
    return { ok: true, listed: counts.listed, fetched, excluded: excluded.length };
  } finally {
    reader.close();
  }
}
