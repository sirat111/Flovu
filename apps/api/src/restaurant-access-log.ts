import { recordOperatorAccess } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  SqlStateSchema,
  type RecordOperatorAccessError,
  type RecordOperatorAccessInput,
} from '@fluvo/schemas';
import {
  StaffAccessStartLeftOpen,
  type StaffAccessAuditEntry,
  type StaffAccessAuditWrite,
} from './staff-access/access-audit.js';

// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4), damit der Inhaber sie im
// eigenen Protokoll sieht. Das ist der normale Restaurant-Weg (`withTenant`, Rolle `fluvo_app`, RLS) und darum weder
// Betreiber-Code noch Teil des Ordners der Zugriffs-Sitzung, der keine Datenbank kennt (Nachtrag 2026-12-14 Punkt 5).
// Die Einhaengestelle setzt diesen Schreiber mit dem des Betreiber-Protokolls zusammen.

const EVENTS: Readonly<Record<StaffAccessAuditEntry['event'], RecordOperatorAccessInput['event']>> =
  {
    started: 'entered',
    ended: 'left',
  };

// Der Kern-Befehl hat den Eintrag abgelehnt. Fester Text mit dem Code der Ablehnung, nie das Konto oder das Restaurant.
export class RestaurantAccessLogRefused extends Error {
  override readonly name = 'RestaurantAccessLogRefused';
  constructor(reason: RecordOperatorAccessError) {
    super(`restaurant access log: entry refused (${reason})`);
  }
}

// Die Datenbank hat den Eintrag nicht angenommen. Eigene Klasse, damit Logzeile und Meldung sagen, welches der beiden
// Protokolle scheiterte. Fester Text, nie das Konto, das Restaurant oder der Text des Fehlers; der SQLSTATE steht als
// `code` am Fehler selbst, denn der Meldeweg sucht ihn nur dort und eine Ebene tiefer, und der Einloese-Weg verpackt
// diesen Fehler noch einmal. Ohne gueltigen SQLSTATE fehlt `code`.
export class RestaurantAccessLogWriteFailed extends Error {
  override readonly name = 'RestaurantAccessLogWriteFailed';
  declare readonly code?: string;
  constructor(cause: unknown) {
    super('restaurant access log: entry could not be written', { cause });
    const code = codeOf(cause);
    if (code !== undefined) this.code = code;
  }
}

// Das Restaurant kommt aus dem Eintrag der Zugriffs-Sitzung, nie aus einer Anfrage. Eine Ablehnung wird geworfen:
// Fuer den Aufrufer ist ein nicht geschriebener Eintrag ein Fehler, kein erwartbarer Ausgang.
export async function writeRestaurantAccessLog(entry: StaffAccessAuditEntry): Promise<void> {
  let result: Awaited<ReturnType<typeof recordOperatorAccess>>;
  try {
    result = await withTenant(entry.tenantId, (tx) =>
      recordOperatorAccess(tx, { event: EVENTS[entry.event], account_id: entry.accountId }),
    );
  } catch (error) {
    throw new RestaurantAccessLogWriteFailed(error);
  }
  if (!result.ok) throw new RestaurantAccessLogRefused(result.error);
}

// Mehrere Schreibfehler eines Eintrags auf einmal. Fester Text; die einzelnen Fehler stehen in `errors`, der erste
// dazu als `cause`. Als `code` traegt er den SQLSTATE des ersten Fehlers, der selbst oder an seiner Ursache einen hat:
// Der Meldeweg liest den SQLSTATE nur am Fehler und eine Ebene tiefer, ein SQLSTATE hinter einem ersten Fehler ohne
// einen ginge ihm sonst verloren. Ohne gueltigen SQLSTATE fehlt `code`.
export class PairedAccessAuditFailed extends AggregateError {
  override readonly name = 'PairedAccessAuditFailed';
  declare readonly code?: string;
  constructor(errors: readonly [unknown, ...unknown[]]) {
    super(errors, 'staff access: an access could not be written to both logs', {
      cause: errors[0],
    });
    const code = errors.map(codeOf).find((found) => found !== undefined);
    if (code !== undefined) this.code = code;
  }
}

// Der SQLSTATE eines Fehlers selbst oder, wie bei drizzle (Fehler des Treibers als `cause`), seiner Ursache. Nur ein
// Wert, den auch der Meldeweg annimmt (`SqlStateSchema`): Ein anderer Code wie `ECONNREFUSED` wuerde dort verworfen und
// einen gueltigen weiter unten oder in einem spaeteren Fehler verdecken. Gelesen wird nur der Code, nie die Meldung.
function codeOf(error: unknown): string | undefined {
  return sqlStateOf(fieldOf(error, 'code')) ?? sqlStateOf(fieldOf(fieldOf(error, 'cause'), 'code'));
}

function sqlStateOf(candidate: unknown): string | undefined {
  const parsed = SqlStateSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

function fieldOf(value: unknown, field: 'code' | 'cause'): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

// Ein Schreiber fuer beide Protokolle, erst das des Betreibers, dann das des Restaurants.
//
// Beginn: Es darf nie einer allein stehen bleiben, denn ohne beide Eintraege entsteht der Zugriff nicht. Scheitert das
// Betreiber-Protokoll, wird das Restaurant gar nicht erst beschrieben. Scheitert danach das Restaurant, bekommt das
// Betreiber-Protokoll ein Ende zu dem Beginn, der schon steht (es ist unveraenderlich, zuruecknehmen geht nicht), mit
// dem Grund `start_not_recorded`, und der urspruengliche Fehler geht weiter. Scheitert auch dieses Ende, bleibt der
// Beginn offen stehen; das sagt `StaffAccessStartLeftOpen`, damit der Einloese-Weg die Luecke benennt.
//
// Ins Protokoll des Restaurants geht kein Grund: `operator.left` nennt nur den Betreiber.
//
// Ende: Der Zugriff ist im Speicher schon beendet, einen zweiten Versuch gibt es nicht. Darum wird jedes Protokoll
// versucht, auch wenn das andere scheitert, und danach geworfen.
export function pairedAccessAudit(
  operatorLog: StaffAccessAuditWrite,
  restaurantLog: StaffAccessAuditWrite,
): StaffAccessAuditWrite {
  const start = async (entry: StaffAccessAuditEntry): Promise<void> => {
    await operatorLog(entry);
    try {
      await restaurantLog(entry);
    } catch (error) {
      try {
        await operatorLog({ ...entry, event: 'ended', reason: 'start_not_recorded' });
      } catch (compensation) {
        const failures: readonly [unknown, unknown] = [error, compensation];
        const both = new PairedAccessAuditFailed(failures);
        throw new StaffAccessStartLeftOpen(both, failures, both.code);
      }
      throw error;
    }
  };

  const end = async (entry: StaffAccessAuditEntry): Promise<void> => {
    const outcomes = [
      await settled(() => operatorLog(entry)),
      await settled(() => restaurantLog(entry)),
    ];
    // Gezaehlt werden die gescheiterten Schreiber, nicht die geworfenen Werte: Auch ein geworfenes `undefined` zaehlt.
    const [first, ...rest] = outcomes.filter((outcome): outcome is Failed => !outcome.ok);
    if (first === undefined) return;
    if (rest.length === 0) throw first.error;
    throw new PairedAccessAuditFailed([first.error, ...rest.map((failed) => failed.error)]);
  };

  return (entry) => (entry.event === 'started' ? start(entry) : end(entry));
}

interface Failed {
  readonly ok: false;
  readonly error: unknown;
}
type Outcome = { readonly ok: true } | Failed;

// Haelt den Fehler eines Schreibers fest, statt ihn weiterzugeben, damit der naechste noch laeuft.
async function settled(write: () => Promise<void>): Promise<Outcome> {
  try {
    await write();
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}
