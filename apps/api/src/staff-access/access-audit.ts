import type { CustomerAccessEndReason } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';

// Beginn und Ende eines Zugriffs im Betreiber-Protokoll (ADR 0075 Punkt 4, Nachtrag 2026-12-14 Punkt 5). Das Schreiben
// selbst ist Betreiber-Code und kommt von der Einhaengestelle als Funktion herein; diese Datei kennt weder ihn noch
// die Datenbank. Sie importiert bewusst nur Typen (Logger, Liste der Gruende aus `@fluvo/schemas`), damit auch der
// Betreiber-Ordner die Form des Eintrags von hier nehmen kann.
//
// Der Beginn ist Voraussetzung des Zugriffs und wird vom Einloese-Weg selbst geschrieben. Ein Ende dagegen haelt
// nichts auf: Der Zugriff ist im Speicher schon beendet, wenn es geschrieben wird. Ein Ende nennt immer seinen Grund,
// ein Beginn nie.

interface StaffAccessAuditSubject {
  readonly accountId: string;
  readonly tenantId: string;
}

export type StaffAccessAuditEntry =
  | (StaffAccessAuditSubject & { readonly event: 'started' })
  | (StaffAccessAuditSubject & {
      readonly event: 'ended';
      readonly reason: CustomerAccessEndReason;
    });

export type StaffAccessAuditWrite = (entry: StaffAccessAuditEntry) => Promise<void>;

// Die beendete Sitzung, wie der Speicher sie beim Beenden herausgibt; `expired`, wenn sie dabei schon abgelaufen war.
export interface EndedStaffAccess {
  readonly accountId: string;
  readonly tenantId: string;
  readonly expired?: true;
}

// Schreibt das Ende einer Sitzung mit festem Grund und wirft nie; fuer Stellen, die nur die Sitzung kennen.
export type StaffAccessEndRecorder = (access: EndedStaffAccess) => Promise<void>;

// Schreibt das Ende einer Sitzung mit seinem Grund und wirft nie.
export type StaffAccessEndWriter = (
  access: EndedStaffAccess,
  reason: CustomerAccessEndReason,
) => Promise<void>;

export interface StaffAccessEndWriterOptions {
  readonly write: StaffAccessAuditWrite;
  readonly log: FastifyBaseLogger;
  // Meldung an den Meldeweg; bekommt den Fehler nur, damit dieser Klasse und SQLSTATE liest.
  readonly onFailure: (error: unknown, access: EndedStaffAccess) => void;
}

// Jeder Weg, der eine Sitzung aus dem Speicher nimmt, reicht sie genau einmal hierher. Scheitert das Schreiben, bleibt
// es bei Logzeile und Meldung: Die Sitzung ist nicht mehr im Speicher, ein zweiter Versuch haette nichts, woran er
// haengt. In der Logzeile steht das Restaurant, nie das Konto und nie der Text des Fehlers.
export function createStaffAccessEndWriter(
  options: StaffAccessEndWriterOptions,
): StaffAccessEndWriter {
  return async (access, reason) => {
    try {
      await options.write({
        event: 'ended',
        accountId: access.accountId,
        tenantId: access.tenantId,
        reason,
      });
    } catch (error) {
      options.log.error(
        {
          event: 'staff_access.audit_failed',
          audit_event: 'ended',
          tenant_id: access.tenantId,
          error_class: error instanceof Error ? error.name : typeof error,
        },
        'staff access: end of an access could not be written to the operator log',
      );
      options.onFailure(error, access);
    }
  };
}

// Der Beginn liess sich nicht schreiben. Eigene Klasse ohne Statuscode und mit festem Text: So entscheidet nie ein
// Feld des urspruenglichen Fehlers ueber die Antwort, und der Fehlerweg der App antwortet 500.
export class StaffAccessStartNotRecorded extends Error {
  override readonly name = 'StaffAccessStartNotRecorded';
  constructor(cause: unknown) {
    super('staff access: start of an access could not be written to the operator log', { cause });
  }
}

// Die gescheiterten Schreibvorgaenge eines Beginns zusammen, wie der Schreiber beider Protokolle sie wirft: die
// einzelnen Fehler in `errors` in der Reihenfolge des Schreibens, der SQLSTATE als `code`.
export interface FailedStartWrites extends Error {
  readonly errors: readonly unknown[];
  readonly code?: string;
}

// Der Beginn steht im Betreiber-Protokoll, aber weder im Protokoll des Restaurants noch mit seinem ausgleichenden Ende:
// eine Luecke, die der Einloese-Weg eigens benennt. Entsteht aus dem einen gescheiterten Schreibvorgang, der als
// `cause` bleibt; `causeClasses` sind die Klassen seiner Fehler (fuer die Logzeile, nie ein Text), `code` sein
// SQLSTATE, den der Meldeweg nur am Fehler und eine Ebene tiefer sucht. Fester Text.
export class StaffAccessStartLeftOpen extends Error {
  override readonly name = 'StaffAccessStartLeftOpen';
  readonly causeClasses: readonly string[];
  declare readonly code?: string;
  constructor(failed: FailedStartWrites) {
    super('staff access: start of an access stands in the operator log without its end', {
      cause: failed,
    });
    this.causeClasses = failed.errors.map((failure) =>
      failure instanceof Error ? failure.name : typeof failure,
    );
    if (failed.code !== undefined) this.code = failed.code;
  }
}
