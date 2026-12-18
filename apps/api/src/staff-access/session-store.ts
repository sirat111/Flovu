import type { RandomBytes } from '@fluvo/core';
import type { CustomerAccessSessionEndReason } from '@fluvo/schemas';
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

// Eine laufende Sitzung fuer die Kontopruefung im Aufraeum-Takt. `handle` ist der gespeicherte Hash, nie der
// Sitzungswert: Der Takt soll genau diese Sitzung beenden koennen, ohne den Wert zu kennen, und eine neue Sitzung
// desselben Kontos traegt ein anderes Handle. Traegt Handle, Stand der Zugangsdaten und Konto zusammen und darf deshalb
// nie als Ganzes in einen Logger oder eine Meldung.
export interface OpenStaffAccess extends CheckableStaffAccess {
  readonly handle: string;
}

// Eine Sitzung, wie ein Weg sie zum Beenden aus dem Speicher nimmt. `expired`: Sie war in diesem Augenblick schon
// abgelaufen (Leerlauf oder absoluter Deckel), nur noch nicht aufgeraeumt; ihr Ende heisst dann immer `expired`, gleich
// welcher Weg sie nahm. Das weiss nur, wer beim Herausnehmen die Uhr mitgibt; einer laufenden Sitzung fehlt die Angabe.
export interface TakenStaffAccess extends StaffAccess {
  readonly expired?: true;
}

export interface RedeemedStaffAccess {
  readonly session: string;
  readonly access: StaffAccess;
  // Die Sitzung, die das Einloesen beendet hat, damit der Aufrufer ihr Ende protokollieren kann.
  readonly ended: TakenStaffAccess | null;
}

// Eine Sitzung, deren Beginn noch geschrieben wird. Sie ist nur vorgemerkt: Kein anderer Weg sieht oder beendet sie,
// bis `commit` sie anlegt. Traegt den Sitzungswert und darf deshalb nie in einen Logger oder eine Meldung.
export type PendingStaffAccess = RedeemedStaffAccess;

// Warum eine vorgemerkte Sitzung nicht mehr angelegt wird: Das Ende der Betreiber-Sitzung, das Herunterfahren oder ein
// neueres Ticket desselben Kontos hat sie gestrichen. Der Aufrufer schreibt dann nach dem Beginn genau dieses Ende.
export type StaffAccessCommit =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: Extract<
        CustomerAccessSessionEndReason,
        'operator_session_ended' | 'shutdown' | 'displaced'
      >;
    };

export interface StaffAccessStore {
  // Macht ein aelteres, noch offenes Ticket des Kontos ungueltig; eine laufende Sitzung bleibt.
  issueTicket(target: StaffAccessTarget, now: Date): string;
  // Einmalig: Das Ticket ist danach verbraucht, gleich wie es weitergeht. Erst hier endet eine laufende Sitzung des
  // Kontos (ein Restaurant gleichzeitig, ADR 0075 Punkt 8.5), denn ein nie abgeschicktes Ticket soll keinen laufenden
  // Zugriff abbrechen. Die neue Sitzung ist nur vorgemerkt, bis `commit` oder `abandon`; je Konto hoechstens eine, eine
  // aeltere vorgemerkte ist damit verdraengt.
  reserveTicket(ticket: string, now: Date): PendingStaffAccess | null;
  // Nach dem geschriebenen Beginn: legt die vorgemerkte Sitzung an, ausser ein anderer Weg hat sie inzwischen gestrichen.
  commit(pending: PendingStaffAccess): StaffAccessCommit;
  // Der Beginn liess sich nicht schreiben: Die vorgemerkte Sitzung verschwindet ohne Ende, auch eine gestrichene.
  abandon(pending: PendingStaffAccess): void;
  // Vormerken und sofort anlegen, ohne Beginn dazwischen. Nur fuer Aufrufer, die keinen Beginn schreiben; der
  // Einloese-Weg nimmt `reserveTicket` und `commit`.
  redeemTicket(ticket: string, now: Date): RedeemedStaffAccess | null;
  // Jede gueltige Nutzung verlaengert den Leerlauf, nie den absoluten Deckel.
  resolve(session: string, now: Date): StaffAccess | null;
  // Wie `resolve`, dazu der Stand der Zugangsdaten des Tickets fuer die Kontopruefung je Anfrage.
  resolveForAccountCheck(session: string, now: Date): CheckableStaffAccess | null;
  // Die Wege, die eine Sitzung zum Beenden herausnehmen, geben die Uhr mit, damit der Speicher eine schon abgelaufene
  // markiert (`TakenStaffAccess`).
  endSession(session: string, now?: Date): TakenStaffAccess | null;
  // Steht die Sitzung noch im Speicher? Fuer den Aufrufer, der nach einer Kontopruefung, die Zeit brauchte, wissen
  // muss, ob inzwischen ein anderer Weg sie beendet hat. Keine Nutzung: verlaengert den Leerlauf nicht.
  isStored(session: string): boolean;
  // Ende der Betreiber-Sitzung des Kontos: beendet Zugriff und offenes Ticket und streicht eine vorgemerkte Sitzung.
  endForAccount(accountId: string, now?: Date): TakenStaffAccess | null;
  // Vergisst Abgelaufenes und meldet die abgelaufenen Sitzungen, jede genau einmal.
  sweep(now: Date): StaffAccess[];
  // Nicht abgelaufene Sitzungen; kein Gebrauch, verlaengert also den Leerlauf nicht.
  openSessions(now: Date): OpenStaffAccess[];
  endByHandle(handle: string, now?: Date): TakenStaffAccess | null;
  // Herunterfahren: jede Sitzung genau einmal, auch eine abgelaufene, deren Ende noch nicht gemeldet ist; Tickets
  // verfallen, vorgemerkte Sitzungen sind gestrichen. Danach entsteht keine Sitzung mehr, auch nicht aus einem spaeter
  // ausgestellten Ticket: Ihr Ende stuende nie im Protokoll. Ohne Uhr und damit ohne Markierung: Hier endet jede mit
  // dem Grund des Herunterfahrens.
  endAll(): StaffAccess[];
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

// Ohne Uhr kein Urteil: Dann bleibt die Sitzung unmarkiert.
function takenOf(entry: SessionEntry, now: Date | undefined): TakenStaffAccess {
  const access = accessOf(entry);
  return now !== undefined && isExpired(entry, now.getTime())
    ? { ...access, expired: true }
    : access;
}

interface PendingEntry {
  readonly pending: PendingStaffAccess;
  readonly key: string;
  readonly entry: SessionEntry;
}

type StruckReason = Extract<StaffAccessCommit, { readonly ok: false }>['reason'];

// Vorgemerkte Sitzungen, je Konto hoechstens eine, fuer sich abgelegt: Kein Weg ausser `commit` und `abandon` findet
// sie. Eine gestrichene behaelt ihren Grund, bis der Einloese-Weg ihn abholt; schwach gehalten, damit eine nie
// abgeholte nichts festhaelt.
function createReservations() {
  const pendings = new Map<string, PendingEntry>();
  const struck = new WeakMap<PendingStaffAccess, StruckReason>();

  function strike(accountId: string, reason: StruckReason): void {
    const found = pendings.get(accountId);
    if (found === undefined) return;
    pendings.delete(accountId);
    struck.set(found.pending, reason);
  }

  return {
    // Eine aeltere Vormerkung desselben Kontos ist damit verdraengt.
    hold(found: PendingEntry): void {
      strike(found.pending.access.accountId, 'displaced');
      pendings.set(found.pending.access.accountId, found);
    },
    strike,
    strikeAll(reason: StruckReason): void {
      for (const accountId of [...pendings.keys()]) strike(accountId, reason);
    },
    // Gibt die Vormerkung zum Anlegen heraus oder nennt, warum sie gestrichen ist.
    take(pending: PendingStaffAccess): PendingEntry | StruckReason {
      const reason = struck.get(pending);
      if (reason !== undefined) {
        struck.delete(pending);
        return reason;
      }
      const found = pendings.get(pending.access.accountId);
      // Jede Vormerkung wird genau einmal angelegt, gestrichen oder aufgegeben; alles andere ist ein Fehler im Aufrufer.
      if (found?.pending !== pending)
        throw new Error('staff access: commit of an unknown reservation');
      pendings.delete(pending.access.accountId);
      return found;
    },
    drop(pending: PendingStaffAccess): void {
      struck.delete(pending);
      if (pendings.get(pending.access.accountId)?.pending === pending) {
        pendings.delete(pending.access.accountId);
      }
    },
    keys: (): string[] => [...pendings.values()].map((found) => found.key),
  };
}

export function createStaffAccessStore(deps: RandomBytes): StaffAccessStore {
  // Getrennte Ablagen: Ein Ticket gilt nie als Sitzung und umgekehrt, eine vorgemerkte nie als angelegte.
  const tickets = new Map<string, TicketEntry>();
  const sessions = new Map<string, SessionEntry>();
  const reservations = createReservations();
  let shutDown = false;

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
  function takeSessionOf(accountId: string, now: Date | undefined): TakenStaffAccess | null {
    for (const [key, entry] of sessions) {
      if (entry.accountId === accountId) {
        sessions.delete(key);
        return takenOf(entry, now);
      }
    }
    return null;
  }

  function reserveTicket(ticket: string, now: Date): PendingStaffAccess | null {
    if (shutDown) return null;
    const key = hashOf(ticket);
    const entry = tickets.get(key);
    if (entry === undefined) return null;
    tickets.delete(key);
    if (now.getTime() - entry.issuedAt >= STAFF_ACCESS_TICKET_MS) return null;
    const ended = takeSessionOf(entry.accountId, now);
    const session = newToken();
    const reserved: SessionEntry = {
      accountId: entry.accountId,
      tenantId: entry.tenantId,
      credentialsMark: entry.credentialsMark,
      startedAt: now.getTime(),
      lastUsedAt: now.getTime(),
    };
    const pending: PendingStaffAccess = { session, access: accessOf(reserved), ended };
    reservations.hold({ pending, key: hashOf(session), entry: reserved });
    return pending;
  }

  function commit(pending: PendingStaffAccess): StaffAccessCommit {
    const found = reservations.take(pending);
    if (typeof found === 'string') return { ok: false, reason: found };
    sessions.set(found.key, found.entry);
    return { ok: true };
  }

  return {
    reserveTicket,
    commit,
    abandon: (pending) => reservations.drop(pending),
    issueTicket({ accountId, tenantId, credentialsMark }, now) {
      dropTicketsOf(accountId);
      const ticket = newToken();
      // Nach dem Herunterfahren bleibt das Ticket ungespeichert und damit nicht einloesbar; die Form bleibt gleich.
      if (shutDown) return ticket;
      tickets.set(hashOf(ticket), {
        accountId,
        tenantId,
        credentialsMark,
        issuedAt: now.getTime(),
      });
      return ticket;
    },
    redeemTicket(ticket, now) {
      const pending = reserveTicket(ticket, now);
      if (pending !== null) commit(pending);
      return pending;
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
    isStored(session) {
      return sessions.has(hashOf(session));
    },
    endSession(session, now) {
      const key = hashOf(session);
      const entry = sessions.get(key);
      if (entry === undefined) return null;
      sessions.delete(key);
      return takenOf(entry, now);
    },
    endForAccount(accountId, now) {
      dropTicketsOf(accountId);
      reservations.strike(accountId, 'operator_session_ended');
      return takeSessionOf(accountId, now);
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
    openSessions(now) {
      const at = now.getTime();
      const open: OpenStaffAccess[] = [];
      for (const [handle, entry] of sessions) {
        if (isExpired(entry, at)) continue;
        open.push({ handle, access: accessOf(entry), credentialsMark: entry.credentialsMark });
      }
      return open;
    },
    endByHandle(handle, now) {
      const entry = sessions.get(handle);
      if (entry === undefined) return null;
      sessions.delete(handle);
      return takenOf(entry, now);
    },
    endAll() {
      shutDown = true;
      tickets.clear();
      reservations.strikeAll('shutdown');
      const all = [...sessions.values()].map(accessOf);
      sessions.clear();
      return all;
    },
    storedKeys() {
      return [...tickets.keys(), ...sessions.keys(), ...reservations.keys()];
    },
  };
}
