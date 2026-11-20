// Öffnen des Löschregisters im Ernstfall (ADR 0066 Abschnitt 7), nach `register-fetch`: jedes Register-Objekt im Ordner
// `deletion-register/` mit dem privaten Schlüssel, der nur über stdin kommt und nur über die Leitung an age geht. Jede
// Zeile wird geprüft und muss zu ihrem Objektnamen passen. Erst wenn alle geöffnet und geprüft sind, geht die Liste
// nach stdout — eine Zeile JSON je Eintrag, nach Nummer sortiert, personenfrei — für `register:apply` in apps/api.
// Scheitert ein Objekt, gibt es keine Liste, auch keine halbe: Eine unvollständige Liste sähe vollständig aus.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { KEY_INPUT_FAILURE, MAX_KEY_INPUT, parseIdentities } from '../decrypt.ts';
import { writeLine } from '../fetch.ts';
import type { Log } from '../log.ts';
import { ageDecryptCommand, type Command, type Spawn } from '../pipeline.ts';
import { readSecretInput } from '../secret-input.ts';
import { runAgeBytes } from './age.ts';
import { entryLine, isRegisterObjectName, parseEntryLine, registerObjectName } from './entry.ts';
import { REGISTER_LOCAL_FOLDER } from './fetch.ts';

export type RegisterDecryptReason =
  | 'not_found'
  | 'key_missing'
  | 'key_invalid'
  | 'key_unreadable'
  | 'aborted'
  | 'age_failed'
  | 'entry_invalid'
  | 'entry_mismatch'
  | 'output_failed';
export type RegisterDecryptResult =
  { ok: true; entries: number } | { ok: false; reason: RegisterDecryptReason };

// Eine Zeile ist rund 200 Bytes; mehr als das hier ist kein Register-Objekt.
const MAX_PLAIN_BYTES = 4096;
const AGE_TIMEOUT_MS = 30_000;

async function registerNames(folder: string): Promise<string[] | undefined> {
  try {
    return (await readdir(folder)).filter(isRegisterObjectName).sort();
  } catch {
    // Fehlt oder ist nicht lesbar: Der Systemfehler nennt den Pfad und bleibt außen vor.
    return undefined;
  }
}

export async function runRegisterDecrypt(o: {
  dir: string;
  stdin: Readable;
  stdout: Writable;
  log: Log;
  command?: Command;
  spawn?: Spawn;
  signal?: AbortSignal;
}): Promise<RegisterDecryptResult> {
  const fail = (reason: RegisterDecryptReason, name?: string): RegisterDecryptResult => {
    o.log('register_decrypt_failed', { reason, ...(name === undefined ? {} : { name }) });
    return { ok: false, reason };
  };
  const folder = join(o.dir, REGISTER_LOCAL_FOLDER);
  const names = await registerNames(folder);
  if (names === undefined) return fail('not_found');

  const input = await readSecretInput(o.stdin, MAX_KEY_INPUT, o.signal);
  if (!input.ok) return fail(KEY_INPUT_FAILURE[input.reason]);
  const parsed = parseIdentities(input.data);
  if (!parsed.ok) return fail(parsed.reason);

  const lines: string[] = [];
  for (const name of names) {
    if (o.signal?.aborted === true) return fail('aborted');
    const plain = await runAgeBytes({
      command: o.command ?? ageDecryptCommand(),
      args: [join(folder, name)],
      input: Buffer.from(parsed.identities),
      maxOutputBytes: MAX_PLAIN_BYTES,
      timeoutMs: AGE_TIMEOUT_MS,
      ...(o.spawn === undefined ? {} : { spawn: o.spawn }),
    });
    if (plain === undefined) return fail('age_failed', name);
    const text = plain.toString('utf8');
    const entry = text.endsWith('\n') ? parseEntryLine(text.slice(0, -1)) : undefined;
    if (entry === undefined) return fail('entry_invalid', name);
    // Inhalt und Name gehören zusammen; ein vertauschtes Objekt fiele sonst nicht auf.
    if (registerObjectName(entry) !== name) return fail('entry_mismatch', name);
    lines.push(entryLine(entry));
  }
  if (!(await writeLine(o.stdout, lines.map((line) => `${line}\n`).join('')))) {
    return fail('output_failed');
  }
  o.log('register_decrypt_succeeded', { entries: lines.length });
  return { ok: true, entries: lines.length };
}
