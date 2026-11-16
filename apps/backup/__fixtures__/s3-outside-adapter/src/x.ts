// Absichtlich verboten (Gegenprobe für backup-import-rules.test.ts): Die S3-Bibliothek gehört nur in
// den Speicher-Adapter src/storage/s3.ts (Regel 10). Diese Datei liegt außerhalb und muss
// `s3-only-in-storage-adapter` verletzen.
import { PutObjectCommand } from '@aws-sdk/client-s3';

export const probe = PutObjectCommand;
