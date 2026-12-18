import type { FastifyBaseLogger } from 'fastify';
import {
  reportStaffAccessProblem,
  type StaffAccessEnding,
  type StaffAccessReportPoint,
} from './end-of-access.js';
import type { StaffAccessStore } from './session-store.js';
import type { StaffAccessSweepLoop } from './sweep-loop.js';

// Herunterfahren mit laufendem Zugriff (ADR 0075 Punkt 2 und 4): Sitzungen liegen nur im Arbeitsspeicher. Damit ihr
// Ende trotzdem im Betreiber-Protokoll steht, endet beim Herunterfahren jede mit dem Grund `shutdown`. Der Takt plant
// zuerst keinen Durchlauf mehr; ein laufender schreibt seine Enden noch, und auf ihn wird gewartet. Die uebrigen
// Sitzungen warten nicht auf ihn, sondern enden sofort. Abgewartet wird auch ein Ende, das schon vorher lief und auf das
// sonst niemand wartet (das Ende mit der Betreiber-Sitzung), und eine Einloesung, deren Beginn noch geschrieben wird:
// Ihre gestrichene Sitzung endet erst danach (`whileStarting`). Takt und Schreiben teilen sich eine Frist, damit das
// Herunterfahren der uebrigen Schleifen nicht um ein zweites Budget spaeter beginnt. Nach der Frist bleibt es bei einer
// Warnung mit Zahl und Restaurants der offenen Enden und einer Meldung; nie Konto, Sitzungswert oder Hash. Fehlt kein
// Ende und hielt nur der Takt nicht rechtzeitig an, sagt eine eigene Warnung genau das, ohne Meldung.

export interface StaffAccessShutdownOptions {
  readonly loop: Pick<StaffAccessSweepLoop, 'stop'>;
  readonly store: Pick<StaffAccessStore, 'endAll'>;
  // `settled` laesst das Herunterfahren auch auf Enden warten, die ausserhalb von ihm und vom Takt laufen; ohne Angabe
  // nur fuer Ersatzteile, die keine solchen Enden kennen.
  readonly ending: Pick<StaffAccessEnding, 'end' | 'pendingTenants'> &
    Partial<Pick<StaffAccessEnding, 'settled'>>;
  readonly log: FastifyBaseLogger;
  readonly report: StaffAccessReportPoint;
  readonly timeoutMs: number;
}

export async function shutDownStaffAccess(options: StaffAccessShutdownOptions): Promise<void> {
  const { loop, store, ending, log, report, timeoutMs } = options;
  const halted = loop.stop();
  // Die Enden laufen nebeneinander, damit ein haengendes Schreiben die uebrigen nicht festhaelt. `allSettled`: Lehnt ein
  // Ende trotz seines Vertrags ab, wird auf die uebrigen trotzdem gewartet, und nichts wirft aus dem Herunterfahren.
  const ends = store.endAll().map((access) => ending.end(access, 'shutdown'));
  const others = ending.settled === undefined ? [] : [ending.settled()];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gaveUp: boolean;
  try {
    const timedOut = new Promise<true>((done) => {
      timer = setTimeout(() => done(true), timeoutMs);
    });
    gaveUp = await Promise.race([
      Promise.allSettled([halted, ...ends, ...others]).then(() => false),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (!gaveUp) return;
  // Offen sein koennen Enden dieses Herunterfahrens, eines Durchlaufs, der beim Halt noch schrieb, und einer Einloesung.
  const tenantIds = ending.pendingTenants();
  if (tenantIds.length === 0) {
    // Nur der Takt hielt nicht rechtzeitig an, etwa an einer haengenden Kontopruefung; kein bekanntes Ende fehlt. Deshalb eine
    // eigene Zeile und keine Meldung: Die Meldung geht nur hinaus, wenn Enden offen sind.
    log.warn(
      { event: 'staff_access.shutdown_sweep_stop_timed_out', close_timeout_ms: timeoutMs },
      'staff access: sweep did not stop in time on shutdown; no known end of an access is missing',
    );
    return;
  }
  log.warn(
    {
      event: 'staff_access.shutdown_end_timed_out',
      close_timeout_ms: timeoutMs,
      pending_end_count: tenantIds.length,
      tenant_ids: tenantIds,
    },
    'staff access: writing the ends of accesses on shutdown timed out',
  );
  reportStaffAccessProblem(report, { type: 'customer_access_shutdown_timed_out' }, null);
}
