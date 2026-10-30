import type { Clock, IdSource, RandomBytes } from '@fluvo/core';
import { pingDatabase } from '@fluvo/db';
import type { MailProvider } from '@fluvo/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { nullMailProvider } from './mail/null-mail-provider.js';

// Ein haengender Mail-Dienst darf die Route nicht blockieren: nach der Frist meldet sie
// `delivery: 'failed'`, die Einladung ist trotzdem ausgestellt.
export const DEFAULT_MAIL_TIMEOUT_MS = 10_000;

// Die Erreichbarkeitspruefung soll schnell „gestoert“ sagen statt zu haengen: das Tablet wartet selbst
// nur wenige Sekunden (ADR 0013).
export const DEFAULT_DATABASE_CHECK_TIMEOUT_MS = 1_500;

// Hereingereicht, damit Tests Zeit und Zufall deterministisch setzen koennen. `mailTimeoutMs` ist
// einstellbar, damit ein Test mit haengendem Adapter nicht die volle Frist wartet. `checkDatabase` ist
// die Mini-Abfrage der Erreichbarkeitspruefung; Tests ersetzen sie hier, um eine gestoerte Datenbank
// nachzustellen.
export interface ApiDeps extends Clock, IdSource, RandomBytes {
  readonly mail?: MailProvider;
  readonly mailTimeoutMs?: number;
  readonly checkDatabase?: () => Promise<void>;
  readonly databaseCheckTimeoutMs?: number;
}

export function defaultDeps(): ApiDeps {
  return {
    now: () => new Date(),
    newId: () => randomUUID(),
    randomBytes: (size) => randomBytes(size),
    mail: nullMailProvider,
    mailTimeoutMs: DEFAULT_MAIL_TIMEOUT_MS,
    checkDatabase: pingDatabase,
    databaseCheckTimeoutMs: DEFAULT_DATABASE_CHECK_TIMEOUT_MS,
  };
}
