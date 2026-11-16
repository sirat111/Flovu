// Anschlussstelle für den zweiten Ort (Regel 10). Der Anbieter steht noch nicht fest (Q87); die
// Umsetzung über die S3-Schnittstelle liegt in s3.ts, „nur lokal“ hier. Der Container darf am
// zweiten Ort nur neu anlegen, nie überschreiben oder löschen (ADR 0059 Frage 8).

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

/** Ohne zweiten Ort: die Sicherung bleibt nur verschlüsselt im Ordner des Containers. */
export function localOnlyStorage(): BackupStorage {
  return {
    kind: 'local-only',
    check: () => Promise.resolve({ ok: true }),
    put: () => Promise.resolve({ ok: true }),
  };
}
