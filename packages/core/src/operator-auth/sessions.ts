import { createHash } from 'node:crypto';
import type { RandomBytes } from '../deps.js';

// Sitzungen des Betreiber-Bereichs (ADR 0071 Punkt 2): 32 Zufallsbytes als base64url, nur im Arbeitsspeicher und nur
// als SHA-256-Hash. Keine Datenbank-Tabelle: Nach jedem Einspielen und Neustart sind alle Sitzungen weg. Ob das Konto
// noch gilt (abgeschaltet, gesperrt, Zugang neu gesetzt), prueft je Anfrage `checkOperatorSession` an der Kontozeile
// mit dem Stand der Zugangsdaten, den sich die Sitzung bei der Anmeldung gemerkt hat;
// so beendet ein Befehl auf dem Server Sitzungen, ohne an diesen Speicher zu kommen. Die Uhr wird hereingereicht.

export const OPERATOR_SESSION_IDLE_MS = 30 * 60 * 1000;
export const OPERATOR_SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;
const MAX_SESSIONS_PER_ACCOUNT = 5;
const MAX_SESSIONS = 50;

// Konto und Stand seiner Zugangsdaten bei der Anmeldung, wie `signInOperator` sie liefert.
export interface OperatorSession {
  readonly accountId: string;
  readonly credentialsMark: string;
}

interface SessionEntry extends OperatorSession {
  readonly startedAt: Date;
  lastUsedAt: number;
}

export interface OperatorSessionsDeps extends RandomBytes {
  // Gerufen, wenn eine Sitzung endet, ohne dass jemand `end(token)` gerufen hat: abgelaufen oder von einer weiteren
  // Anmeldung verdraengt. Was am Konto haengt, endet mit ihr (ADR 0075 Punkt 2). Je Sitzung genau einmal, nachdem sie
  // aus dem Speicher ist, und nur mit der Konto-ID. Synchron und darf nicht werfen: Er laeuft mitten in `start`,
  // `resolve` und `sweep`. `end(token)` meldet nicht, weil wer abmeldet, das Ende selbst meldet und darauf wartet.
  readonly onSessionGone?: (accountId: string) => void;
}

export interface OperatorSessions {
  start(signedIn: OperatorSession, now: Date): string;
  // Jede gueltige Nutzung verlaengert den Leerlauf, nie den absoluten Deckel.
  resolve(token: string, now: Date): OperatorSession | null;
  end(token: string): void;
  // Vergisst jede abgelaufene Sitzung und meldet sie, auch ohne Anfrage; fuer einen Takt.
  sweep(now: Date): void;
  size(): number;
  // Nur die gespeicherten Schluessel (Hashes), zum Pruefen, dass kein Token im Speicher liegt.
  storedKeys(): string[];
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('base64url');

function isExpired(entry: SessionEntry, now: number): boolean {
  return (
    now - entry.lastUsedAt >= OPERATOR_SESSION_IDLE_MS ||
    now - entry.startedAt.getTime() >= OPERATOR_SESSION_ABSOLUTE_MS
  );
}

export function createOperatorSessions(deps: OperatorSessionsDeps): OperatorSessions {
  const sessions = new Map<string, SessionEntry>();

  function forget(key: string, entry: SessionEntry): void {
    sessions.delete(key);
    deps.onSessionGone?.(entry.accountId);
  }

  function forgetExpired(now: number): void {
    for (const [key, entry] of sessions) if (isExpired(entry, now)) forget(key, entry);
  }

  // Die aelteste Sitzung (nach Beginn) unter den Eintraegen, die `match` erfuellen.
  function dropOldest(match: (entry: SessionEntry) => boolean): void {
    let oldest: [string, SessionEntry] | undefined;
    for (const [key, entry] of sessions) {
      if (
        match(entry) &&
        (oldest === undefined || entry.startedAt.getTime() < oldest[1].startedAt.getTime())
      ) {
        oldest = [key, entry];
      }
    }
    if (oldest !== undefined) forget(...oldest);
  }

  const countOf = (accountId: string): number =>
    [...sessions.values()].filter((entry) => entry.accountId === accountId).length;

  return {
    start({ accountId, credentialsMark }, now) {
      forgetExpired(now.getTime());
      while (countOf(accountId) >= MAX_SESSIONS_PER_ACCOUNT) {
        dropOldest((entry) => entry.accountId === accountId);
      }
      while (sessions.size >= MAX_SESSIONS) dropOldest(() => true);
      const token = deps.randomBytes(TOKEN_BYTES).toString('base64url');
      sessions.set(hashOf(token), {
        accountId,
        credentialsMark,
        startedAt: now,
        lastUsedAt: now.getTime(),
      });
      return token;
    },
    resolve(token, now) {
      const key = hashOf(token);
      const entry = sessions.get(key);
      if (entry === undefined) return null;
      if (isExpired(entry, now.getTime())) {
        forget(key, entry);
        return null;
      }
      entry.lastUsedAt = now.getTime();
      return { accountId: entry.accountId, credentialsMark: entry.credentialsMark };
    },
    end(token) {
      sessions.delete(hashOf(token));
    },
    sweep(now) {
      forgetExpired(now.getTime());
    },
    size() {
      return sessions.size;
    },
    storedKeys() {
      return [...sessions.keys()];
    },
  };
}
