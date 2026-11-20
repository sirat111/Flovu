// Holen des Löschregisters im Ernstfall (ADR 0066 Abschnitt 7), nach dem Rückspielen und vor dem Start: alle
// Register-Objekte vom zweiten Ort in den Ordner `deletion-register/` im Sicherungsordner, verschlüsselt, wie sie
// sind. Der Lese-Zugang kommt nur über stdin, wie bei `fetch`; der Zugang des Servers liest nie. Jedes Objekt landet
// erst unter seinem Namen, wenn Prüfsumme und Länge stimmen (gleicher Weg wie bei den Sicherungen). Was schon da ist,
// bleibt: Ein zweiter Lauf holt nur Neues. stdout trägt nur die Zahl der Objekte im Ordner; Meldungen gehen über `log`.
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { readCredentials, store, writeLine, type FetchReason } from '../fetch.ts';
import type { Log } from '../log.ts';
import type { BackupReader, ReadCredentials } from '../storage/storage.ts';
import { isRegisterObjectName } from './entry.ts';

export const REGISTER_LOCAL_FOLDER = 'deletion-register';
// Ein Register-Objekt ist eine verschlossene Zeile, wenige hundert Bytes. Was viel größer ist, ist keins und kommt
// nicht auf die Platte.
const MAX_OBJECT_BYTES = 64 * 1024;

export type RegisterFetchResult =
  { ok: true; listed: number; fetched: number } | { ok: false; reason: FetchReason };

function endedBy(signal: AbortSignal): 'aborted' | 'timed_out' {
  const reason: unknown = signal.reason;
  return reason instanceof DOMException && reason.name === 'TimeoutError' ? 'timed_out' : 'aborted';
}

export async function runRegisterFetch(o: {
  dir: string;
  stdin: Readable;
  stdout: Writable;
  log: Log;
  openReader: (credentials: ReadCredentials) => BackupReader;
  signal?: AbortSignal;
}): Promise<RegisterFetchResult> {
  const fail = (reason: FetchReason, name?: string): RegisterFetchResult => {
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
  const reader = o.openReader(credentials.value);
  try {
    const listed = await reader.list(o.signal);
    if (!listed.ok) return fail(stopped() ?? listed.reason);
    // Nur Register-Namen; alles andere im Speicher erscheint nirgends.
    const names = listed.names.filter(isRegisterObjectName).sort();
    const present = new Set(await readdir(folder));
    let fetched = 0;
    for (const name of names) {
      if (present.has(name)) continue;
      const early = stopped();
      if (early !== undefined) return fail(early);
      const opened = await reader.open(name, o.signal);
      if (!opened.ok) return fail(stopped() ?? opened.reason, name);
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
    o.log('register_fetch_succeeded', { listed: names.length, fetched, total });
    return { ok: true, listed: names.length, fetched };
  } finally {
    reader.close();
  }
}
