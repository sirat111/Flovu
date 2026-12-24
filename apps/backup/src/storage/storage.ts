// Anschlussstelle für den zweiten Ort (Regel 10). Der Anbieter steht noch nicht fest (Q87); die
// Umsetzung über die S3-Schnittstelle liegt in s3.ts, „nur lokal“ hier. Der Container darf am
// zweiten Ort nur neu anlegen, nie überschreiben oder löschen (ADR 0059 Frage 8).
import type { Readable } from 'node:stream';

export type PutInput = {
  name: string;
  filePath: string;
  sha256Base64: string;
  bytes: number;
  retainUntil: Date;
};
export type PutResult =
  | { ok: true }
  | { ok: false; reason: 'exists' | 'checksum_mismatch' | 'denied' | 'unreachable' | 'unknown' };
export type StorageCheck =
  { ok: true } | { ok: false; reason: 'lock_not_enabled' | 'denied' | 'unreachable' | 'unknown' };
export type BackupStorage = {
  kind: 'local-only' | 's3';
  check(): Promise<StorageCheck>;
  put(input: PutInput): Promise<PutResult>;
};

// Lesen vom zweiten Ort gibt es nur im Ernstfall und nur mit dem Lese-Zugang des Betreibers, den er
// für diesen einen Lauf über stdin hereinreicht. Der Zugang des Servers liest nie (ADR 0062 A).
export type ReadCredentials = { accessKeyId: string; secretAccessKey: string };
export type ReadFailure =
  'denied' | 'credentials_rejected' | 'unreachable' | 'stalled' | 'not_found' | 'unknown';
export type ListResult = { ok: true; names: string[] } | { ok: false; reason: ReadFailure };
/**
 * `storedAt`: wann der Speicher diese Fassung des Objekts abgelegt hat. Er setzt die Zeit selbst; wer nur anlegen
 * darf, kann sie nicht wählen. Nennt er keine, bleibt sie leer.
 */
export type StoredObject = { name: string; storedAt: Date | undefined };
export type ListStoredResult =
  { ok: true; objects: StoredObject[] } | { ok: false; reason: ReadFailure };
/**
 * Inhalt samt der Prüfsumme, die der Speicher beim Anlegen geprüft hat, der Länge und der Zeit, die er nennt —
 * fehlt eine davon, bleibt sie leer.
 */
export type OpenResult =
  | {
      ok: true;
      body: Readable;
      sha256Base64: string | undefined;
      bytes: number | undefined;
      storedAt: Date | undefined;
    }
  | { ok: false; reason: ReadFailure };
export type BackupReader = {
  /** Alle Namen unter dem Präfix, ungefiltert: Was davon eine Sicherung ist, entscheidet der Aufrufer. */
  list(signal?: AbortSignal): Promise<ListResult>;
  /** Wie `list`, dazu je Objekt die Zeit des Speichers. */
  listStored(signal?: AbortSignal): Promise<ListStoredResult>;
  open(name: string, signal?: AbortSignal): Promise<OpenResult>;
  /** Gibt offene Verbindungen frei; danach ist der Leser nicht mehr zu benutzen. */
  close(): void;
};

/** Ohne zweiten Ort: die Sicherung bleibt nur verschlüsselt im Ordner des Containers. */
export function localOnlyStorage(): BackupStorage {
  return {
    kind: 'local-only',
    check: () => Promise.resolve({ ok: true }),
    put: () => Promise.resolve({ ok: true }),
  };
}
