import type { Clock, IdSource, RandomBytes } from '@fluvo/core';
import type { MailProvider } from '@fluvo/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { nullMailProvider } from './mail/null-mail-provider.js';

// Frist fuer den Mail-Adapter beim Einladungsversand (security-reviewer R2): antwortet der Dienst nicht
// binnen dieser Zeit, meldet die Route `delivery: 'failed'` — die Einladung ist trotzdem ausgestellt.
export const DEFAULT_MAIL_TIMEOUT_MS = 10_000;

// Hereingereichte Umwelt der HTTP-Grenze: Uhr, ID-Erzeuger und Zufall (ADR 0020-Muster der Kern-Befehle)
// sowie der Mail-Port fuer den Einladungsversand (AP-027, ADR 0026 Teilentscheidung 2). `buildApp` nimmt
// sie optional entgegen, damit Tests Zeit und Zufall deterministisch setzen koennen; im Betrieb gelten die
// Plattform-Quellen. `mail` ist optional, damit Tests nur Uhr/ID/Zufall setzen muessen — fehlt er, nimmt
// `buildApp` den Null-Adapter (Pilot: manueller Versand). `mailTimeoutMs` ist optional (Standard
// `DEFAULT_MAIL_TIMEOUT_MS`), damit ein Test mit haengendem Adapter nicht 10 s warten muss.
export interface ApiDeps extends Clock, IdSource, RandomBytes {
  readonly mail?: MailProvider;
  readonly mailTimeoutMs?: number;
}

export function defaultDeps(): ApiDeps {
  return {
    now: () => new Date(),
    newId: () => randomUUID(),
    randomBytes: (size) => randomBytes(size),
    mail: nullMailProvider,
    mailTimeoutMs: DEFAULT_MAIL_TIMEOUT_MS,
  };
}
