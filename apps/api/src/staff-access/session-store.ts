import type { RandomBytes } from '@fluvo/core';
import { createHash } from 'node:crypto';

// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Punkt 1 und 2, Nachtrag 2026-12-14 Punkt 5):
// Einmal-Ticket und Zugriffs-Sitzung, je 32 Zufallsbytes als base64url, nur im Arbeitsspeicher und nur als
// SHA-256-Hash. Nach jedem Einspielen und Neustart ist beides weg. Der Speicher kennt nur Kennungen (Konto,
// Restaurant), keine Datenbank und keinen Betreiber-Code; ob das Konto noch gilt, prueft der Aufrufer. Die Uhr wird
// hereingereicht.

export const STAFF_ACCESS_TICKET_MS = 60 * 1000;
export const STAFF_ACCESS_IDLE_MS = 15 * 60 * 1000;
export const STAFF_ACCESS_ABSOLUTE_MS = 60 * 60 * 1000;
const TOKEN_BYTES = 32;

export interface StaffAccessTarget {
  readonly accountId: string;
  readonly tenantId: string;
  // Stand der Zugangsdaten der Betreiber-Sitzung, aus der das Ticket entsteht (Text der Datenbank). Nur damit beendet
  // ein neu gesetzter Zugang den Zugriff bei der Kontopruefung je Anfrage.
  readonly credentialsMark: string;
}

// Eine Zugriffs-Sitzung, wie der Aufrufer sie fuer Anfrage und Protokoll braucht: ohne den Stand der Zugangsdaten,
// den nur die Kontopruefung sieht (`resolveForAccountCheck`).
export interface StaffAccess {
  readonly accountId: string;
  readonly tenantId: string;
  readonly startedAt: Date;
}

export interface CheckableStaffAccess {
  readonly access: StaffAccess;
  readonly credentialsMark: string;
}

export interface RedeemedStaffAccess {
  readonly session: string;
  readonly access: StaffAccess;
  // Die Sitzung, die das Einloesen beendet hat, damit der Aufrufer ihr Ende protokollieren kann.
  readonly ended: StaffAccess | null;
}

export interface StaffAccessStore {
  // Macht ein aelteres, noch offenes Ticket des Kontos ungueltig; eine laufende Sitzung bleibt.
  issueTicket(target: StaffAccessTarget, now: Date): string;
  // Einmalig. Erst hier endet eine laufende Sitzung des Kontos (ein Restaurant gleichzeitig, ADR 0075 Punkt 8.5):
  // Ein nie abgeschicktes Ticket soll keinen laufenden Zugriff abbrechen.
  redeemTicket(ticket: string, now: Date): RedeemedStaffAccess | null;
  // Jede gueltige Nutzung verlaengert den Leerlauf, nie den absoluten Deckel.
  resolve(session: string, now: Date): StaffAccess | null;
  // Wie `resolve`, dazu der Stand der Zugangsdaten des Tickets fuer die Kontopruefung je Anfrage.
  resolveForAccountCheck(session: string, now: Date): CheckableStaffAccess | null;
  endSession(session: string): StaffAccess | null;
  // Ende der Betreiber-Sitzung des Kontos: beendet Zugriff und offenes Ticket.
  endForAccount(accountId: string): StaffAccess | null;
  // Vergisst Abgelaufenes und meldet die abgelaufenen Sitzungen, jede genau einmal.
  sweep(now: Date): StaffAccess[];
  // Nur die gespeicherten Schluessel (Hashes), zum Pruefen, dass kein Klartext im Speicher liegt.
  storedKeys(): string[];
}

interface TicketEntry extends StaffAccessTarget {
  readonly issuedAt: number;
}

// Der Beginn liegt als Zahl im Speicher: Ein herausgegebenes oder hereingereichtes `Date` ist veraenderlich und
// duerfte die absolute Dauer nicht verschieben.
interface SessionEntry extends StaffAccessTarget {
  readonly startedAt: number;
  lastUsedAt: number;
}

const hashOf = (value: string): string => createHash('sha256').update(value).digest('base64url');

const accessOf = ({ accountId, tenantId, startedAt }: SessionEntry): StaffAccess => ({
  accountId,
  tenantId,
  startedAt: new Date(startedAt),
});

function isExpired(entry: SessionEntry, now: number): boolean {
  return (
    now - entry.lastUsedAt >= STAFF_ACCESS_IDLE_MS ||
    now - entry.startedAt >= STAFF_ACCESS_ABSOLUTE_MS
  );
}

export function createStaffAccessStore(deps: RandomBytes): StaffAccessStore {
  // Getrennte Ablagen: Ein Ticket gilt nie als Sitzung und umgekehrt.
  const tickets = new Map<string, TicketEntry>();
  const sessions = new Map<string, SessionEntry>();

  const newToken = (): string => deps.randomBytes(TOKEN_BYTES).toString('base64url');

  // Eine abgelaufene Sitzung bleibt liegen, bis `sweep` ihr Ende meldet; sonst fehlte es im Protokoll.
  function useSession(session: string, now: Date): SessionEntry | null {
    const entry = sessions.get(hashOf(session));
    if (entry === undefined || isExpired(entry, now.getTime())) return null;
    entry.lastUsedAt = now.getTime();
    return entry;
  }

  function dropTicketsOf(accountId: string): void {
    for (const [key, entry] of tickets) if (entry.accountId === accountId) tickets.delete(key);
  }

  // Je Konto gibt es hoechstens eine Sitzung, weil Sitzungen nur aus dem Einloesen entstehen.
  function takeSessionOf(accountId: string): StaffAccess | null {
    for (const [key, entry] of sessions) {
      if (entry.accountId === accountId) {
        sessions.delete(key);
        return accessOf(entry);
      }
    }
    return null;
  }

  return {
    issueTicket({ accountId, tenantId, credentialsMark }, now) {
      dropTicketsOf(accountId);
      const ticket = newToken();
      tickets.set(hashOf(ticket), {
        accountId,
        tenantId,
        credentialsMark,
        issuedAt: now.getTime(),
      });
      return ticket;
    },
    redeemTicket(ticket, now) {
      const key = hashOf(ticket);
      const entry = tickets.get(key);
      if (entry === undefined) return null;
      tickets.delete(key);
      if (now.getTime() - entry.issuedAt >= STAFF_ACCESS_TICKET_MS) return null;
      const ended = takeSessionOf(entry.accountId);
      const session = newToken();
      const started: SessionEntry = {
        accountId: entry.accountId,
        tenantId: entry.tenantId,
        credentialsMark: entry.credentialsMark,
        startedAt: now.getTime(),
        lastUsedAt: now.getTime(),
      };
      sessions.set(hashOf(session), started);
      return { session, access: accessOf(started), ended };
    },
    resolve(session, now) {
      const entry = useSession(session, now);
      return entry === null ? null : accessOf(entry);
    },
    resolveForAccountCheck(session, now) {
      const entry = useSession(session, now);
      if (entry === null) return null;
      return { access: accessOf(entry), credentialsMark: entry.credentialsMark };
    },
    endSession(session) {
      const key = hashOf(session);
      const entry = sessions.get(key);
      if (entry === undefined) return null;
      sessions.delete(key);
      return accessOf(entry);
    },
    endForAccount(accountId) {
      dropTicketsOf(accountId);
      return takeSessionOf(accountId);
    },
    sweep(now) {
      const at = now.getTime();
      for (const [key, entry] of tickets) {
        if (at - entry.issuedAt >= STAFF_ACCESS_TICKET_MS) tickets.delete(key);
      }
      const expired: StaffAccess[] = [];
      for (const [key, entry] of sessions) {
        if (isExpired(entry, at)) {
          sessions.delete(key);
          expired.push(accessOf(entry));
        }
      }
      return expired;
    },
    storedKeys() {
      return [...tickets.keys(), ...sessions.keys()];
    },
  };
}
