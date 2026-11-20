// Holen einer Sicherung vom zweiten Ort im Ernstfall (ADR 0062 D3, „Rückspielen im Ernstfall“): vor
// `decrypt`. Der Lese-Zugang kommt nur über stdin und lebt nur im Arbeitsspeicher dieses Laufs — nie
// als Argument, in der Umgebung, auf der Platte oder im Protokoll; der Zugang des Servers liest nie.
// Die Datei entsteht als `<name>.partial` und bekommt ihren Namen erst, wenn ihre SHA-256 mit der
// Prüfsumme übereinstimmt, die der Speicher beim Anlegen geprüft hat, und ihre Länge mit der, die er
// nennt. stdout trägt nur den Namen der
// geholten Sicherung; Meldungen gehen über `log` (im Einstieg nach stderr).
import { createHash } from 'node:crypto';
import { link, lstat, open, rm, stat, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { Log } from './log.ts';
import { isBackupFileName, newestBackupName, partialName } from './names.ts';
import { readSecretInput, secretLines } from './secret-input.ts';
import type { BackupReader, OpenResult, ReadCredentials, ReadFailure } from './storage/storage.ts';

type Ended = 'aborted' | 'timed_out';
type CredentialFailure = 'credentials_missing' | 'credentials_invalid' | 'credentials_unreadable';
type DownloadFailure = 'write_failed' | 'unreachable' | 'stalled' | 'size_mismatch' | Ended;

export type FetchReason =
  | 'name_invalid'
  | 'exists'
  | CredentialFailure
  | ReadFailure
  | 'none_available'
  | 'checksum_missing'
  | 'checksum_mismatch'
  | 'size_missing'
  | 'size_mismatch'
  | 'output_failed'
  | DownloadFailure;
export type FetchResult =
  { ok: true; name: string; bytes: number } | { ok: false; reason: FetchReason };

// Zugangsschlüssel und Geheimnis bei S3-Anbietern sind einige Dutzend Zeichen lang.
const MAX_CREDENTIALS_INPUT = 4 * 1024;
const CREDENTIAL = /^[\x21-\x7e]{1,256}$/;
// SHA-256 über die ganze Datei, Base64. Eine Prüfsumme über Teile (`…-<Zahl>`) belegt die Datei nicht.
const SHA256_BASE64 = /^[A-Za-z0-9+/]{43}=$/;
const LATEST = '--latest';

type Target = { kind: 'latest' } | { kind: 'name'; name: string };

function targetOf(args: readonly string[]): Target | undefined {
  const [arg] = args;
  if (args.length !== 1 || arg === undefined) return undefined;
  if (arg === LATEST) return { kind: 'latest' };
  return isBackupFileName(arg) ? { kind: 'name', name: arg } : undefined;
}

function endedBy(signal: AbortSignal): Ended {
  const reason: unknown = signal.reason;
  return reason instanceof DOMException && reason.name === 'TimeoutError' ? 'timed_out' : 'aborted';
}

// Alles, was unter dem Namen schon liegt, zählt — auch ein Link oder Ordner; überschrieben wird nie.
async function taken(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    // Fehlt oder ist nicht prüfbar; Letzteres scheitert spätestens beim Schreiben laut.
    return false;
  }
}

type Credentials =
  { ok: true; value: ReadCredentials } | { ok: false; reason: CredentialFailure | Ended };

/** Zwei Zeilen: Zugangsschlüssel, dann Geheimnis. BOM, Windows-Zeilenenden und Leerzeilen fallen weg. */
export async function readCredentials(
  stdin: Readable,
  signal: AbortSignal | undefined,
): Promise<Credentials> {
  const input = await readSecretInput(stdin, MAX_CREDENTIALS_INPUT, signal);
  if (!input.ok) {
    if (input.reason === 'aborted' && signal !== undefined)
      return { ok: false, reason: endedBy(signal) };
    return {
      ok: false,
      reason: input.reason === 'unreadable' ? 'credentials_unreadable' : 'credentials_invalid',
    };
  }
  const lines = secretLines(input.data);
  if (lines.length === 0) return { ok: false, reason: 'credentials_missing' };
  const [accessKeyId, secretAccessKey] = lines;
  if (
    lines.length !== 2 ||
    accessKeyId === undefined ||
    secretAccessKey === undefined ||
    !CREDENTIAL.test(accessKeyId) ||
    !CREDENTIAL.test(secretAccessKey)
  ) {
    return { ok: false, reason: 'credentials_invalid' };
  }
  return { ok: true, value: { accessKeyId, secretAccessKey } };
}

function asBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === 'string') return Buffer.from(chunk);
  throw new Error('storage body yielded neither bytes nor text');
}

// Zeitlimit der Leitung (Stille mitten im Herunterladen): Unter diesem Namen meldet es der HTTP-Handler
// des Speichers wie auch Node selbst.
const TIMEOUT_ERROR = 'TimeoutError';

function downloadFailure(
  error: unknown,
  writing: boolean,
  signal: AbortSignal | undefined,
): DownloadFailure {
  if (signal?.aborted === true) return endedBy(signal);
  if (writing) return 'write_failed';
  const stalled = error instanceof Error && error.name === TIMEOUT_ERROR;
  return stalled ? 'stalled' : 'unreachable';
}

type Downloaded =
  | { ok: true; written: number; onDisk: number; sha256Base64: string }
  | { ok: false; reason: DownloadFailure };

// Schreibt den Inhalt in die Teildatei (nur für den Eigentümer lesbar) und bildet dabei die SHA-256
// über das, was ankam; gezählt wird, was tatsächlich geschrieben wurde, und am Ende die Dateigröße.
// Ein Rest eines früheren Versuchs unter demselben Namen ist nie eine Sicherung und wird ersetzt.
// Mehr als die genannte Länge wird nie geschrieben: Ein Strom ohne Ende füllte sonst die Platte.
async function download(
  body: Readable,
  path: string,
  maxBytes: number,
  signal: AbortSignal | undefined,
): Promise<Downloaded> {
  let handle: FileHandle;
  try {
    await rm(path, { force: true });
    handle = await open(path, 'wx', 0o600);
  } catch {
    // Der Systemfehler nennt den Pfad; der Grund genügt.
    body.destroy();
    return { ok: false, reason: 'write_failed' };
  }
  const hash = createHash('sha256');
  let written = 0;
  let writing = false;
  const onAbort = (): void => {
    body.destroy();
  };
  if (signal?.aborted === true) onAbort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for await (const chunk of body) {
      const buffer = asBuffer(chunk);
      if (written + buffer.length > maxBytes) {
        // Verlassen der Schleife beendet auch den Strom.
        await handle.close();
        return { ok: false, reason: 'size_mismatch' };
      }
      hash.update(buffer);
      writing = true;
      written += (await handle.write(buffer)).bytesWritten;
      writing = false;
    }
    writing = true;
    await handle.sync();
    await handle.close();
    const onDisk = (await stat(path)).size;
    return { ok: true, written, onDisk, sha256Base64: hash.digest('base64') };
  } catch (error) {
    // Was die Gegenseite oder das System meldet, bleibt außen vor: Es kann Antworten wiederholen.
    // Scheitert auch das Schließen, ändert das nichts: Die Teildatei wird ohnehin gelöscht.
    await handle.close().catch(() => undefined);
    return { ok: false, reason: downloadFailure(error, writing, signal) };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

const isAlreadyThere = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';

export async function runFetch(o: {
  args: readonly string[];
  dir: string;
  stdin: Readable;
  stdout: Writable;
  log: Log;
  openReader: (credentials: ReadCredentials) => BackupReader;
  signal?: AbortSignal;
}): Promise<FetchResult> {
  const fail = (reason: FetchReason, name?: string): FetchResult => {
    o.log('fetch_failed', { reason, ...(name === undefined ? {} : { name }) });
    return { ok: false, reason };
  };
  const stopped = (): Ended | undefined =>
    o.signal?.aborted === true ? endedBy(o.signal) : undefined;

  // Ein ungültiger Name kommt nie ins Protokoll: Er kann alles Mögliche enthalten.
  const target = targetOf(o.args);
  if (target === undefined) return fail('name_invalid');
  const early = stopped();
  if (early !== undefined) return fail(early);
  if (target.kind === 'name' && (await taken(join(o.dir, target.name)))) {
    return fail('exists', target.name);
  }

  const credentials = await readCredentials(o.stdin, o.signal);
  if (!credentials.ok) return fail(credentials.reason);
  const reader = o.openReader(credentials.value);
  try {
    return await fetchWith(reader, target, { ...o, fail, stopped });
  } finally {
    reader.close();
  }
}

async function fetchWith(
  reader: BackupReader,
  target: Target,
  o: {
    dir: string;
    stdout: Writable;
    log: Log;
    signal?: AbortSignal;
    fail: (reason: FetchReason, name?: string) => FetchResult;
    stopped: () => Ended | undefined;
  },
): Promise<FetchResult> {
  const { fail, stopped } = o;
  let name: string;
  if (target.kind === 'latest') {
    const listed = await reader.list(o.signal);
    if (!listed.ok) return fail(stopped() ?? listed.reason);
    // Nur gültige Sicherungsnamen; alles andere im Speicher erscheint nirgends.
    const newest = newestBackupName(listed.names);
    if (newest === undefined) return fail('none_available');
    name = newest;
    if (await taken(join(o.dir, name))) return fail('exists', name);
  } else {
    name = target.name;
  }

  const opened = await reader.open(name, o.signal);
  if (!opened.ok) return fail(stopped() ?? opened.reason, name);
  const stored = await store({ dir: o.dir, name, opened, log: o.log, signal: o.signal });
  if (!stored.ok) return fail(stored.reason, name);
  // Kommt der Name nicht an, weiß der Aufrufer nicht, was er öffnen soll: kein Erfolg. Die Datei bleibt
  // liegen, sie ist vollständig und geprüft; die Meldung nennt ihren Namen.
  if (!(await writeLine(o.stdout, `${name}\n`))) return fail('output_failed', name);
  o.log('fetch_succeeded', { name, bytes: stored.bytes });
  return { ok: true, name, bytes: stored.bytes };
}

export type Stored = { ok: true; bytes: number } | { ok: false; reason: FetchReason };

// Legt den geöffneten Inhalt erst unter seinem Namen ab, wenn Prüfsumme und Länge stimmen. Auch für die
// Register-Objekte (register/fetch.ts).
export async function store(o: {
  dir: string;
  name: string;
  opened: Extract<OpenResult, { ok: true }>;
  log: Log;
  signal: AbortSignal | undefined;
}): Promise<Stored> {
  const { body, sha256Base64: expected, bytes: expectedBytes } = o.opened;
  // Ohne Prüfsumme oder Länge des Speichers ist eine vollständige Ankunft nicht belegbar: lieber kein
  // Rückspielen als eines, das nur so aussieht.
  if (expected === undefined || !SHA256_BASE64.test(expected)) {
    body.destroy();
    return { ok: false, reason: 'checksum_missing' };
  }
  if (expectedBytes === undefined) {
    body.destroy();
    return { ok: false, reason: 'size_missing' };
  }

  const partial = join(o.dir, partialName(o.name));
  const discard = (reason: FetchReason): Promise<Stored> =>
    rm(partial, { force: true })
      .catch(() => o.log('partial_remove_failed', { name: o.name }))
      .then((): Stored => ({ ok: false, reason }));
  const written = await download(body, partial, expectedBytes, o.signal);
  if (!written.ok) return discard(written.reason);
  if (written.sha256Base64 !== expected) return discard('checksum_mismatch');
  // Unabhängig von der Prüfsumme: Was auf der Platte steht, hat genau die Länge, die der Speicher nennt.
  if (written.written !== expectedBytes || written.onDisk !== expectedBytes) {
    return discard('size_mismatch');
  }
  // Ein Link legt nie über eine vorhandene Datei: Kam derselbe Name inzwischen an, bleibt er unberührt.
  try {
    await link(partial, join(o.dir, o.name));
  } catch (error) {
    return discard(isAlreadyThere(error) ? 'exists' : 'write_failed');
  }
  await rm(partial, { force: true }).catch(() => o.log('partial_remove_failed', { name: o.name }));
  return { ok: true, bytes: written.onDisk };
}

export function writeLine(out: Writable, line: string): Promise<boolean> {
  return new Promise((resolve) => {
    // Ein Fehler kommt je nach Strom als Rückmeldung, als Ereignis oder beides — das Ereignis erst nach
    // der Rückmeldung. Der Zuhörer bleibt deshalb stehen; ein unbehandeltes Ereignis beendete sonst den
    // Prozess. Danach schreibt `fetch` nichts mehr nach stdout.
    out.once('error', () => resolve(false));
    out.write(line, (error) => resolve(error === null || error === undefined));
  });
}
