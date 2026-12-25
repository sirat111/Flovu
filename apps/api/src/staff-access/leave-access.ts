import { nameOfStaffAccess } from './access-name.js';
import type { BeforeAccessCheck } from './before-access-check.js';
import type { StaffAccessEnding } from './end-of-access.js';
import type { StaffAccessStore } from './session-store.js';

// Ein Mensch verlässt den Zugriff in diesem Browser: mit „Zugriff beenden“ oder weil sich hier eine Person des
// Restaurants an- oder abmeldet (ADR 0075, Nachtrag 2026-12-25). Beides endet sofort am Server und heißt `left`; ließe
// die Anmeldung nur das Cookie verschwinden, stünde der Zugriff bis zum Leerlauf als offen da und danach als abgelaufen.

export interface LeaveStaffAccessOptions {
  readonly store: StaffAccessStore;
  // War die Sitzung schon abgelaufen, macht die Ende-Stelle aus `left` ein `expired`.
  readonly ending: Pick<StaffAccessEnding, 'end'>;
  readonly now: () => Date;
  // Läuft vor dem Herausnehmen der Sitzung mit derselben Uhr. Ist die Betreiber-Sitzung des Kontos still abgelaufen,
  // endet der Zugriff hier mit `operator_session_ended`, und danach findet sich keine Sitzung mehr; sonst stünde das
  // Verlassen danach als `left` im Protokoll. Wirft nicht (`guardBeforeAccessCheck`).
  readonly beforeAccessCheck?: BeforeAccessCheck;
}

// `other_access`: Die Anfrage nannte einen anderen Zugriff als den laufenden; er läuft unverändert weiter.
export type LeaveStaffAccessResult = 'left' | 'not_active' | 'other_access';

export type LeaveStaffAccess = (session: string, named?: string) => Promise<LeaveStaffAccessResult>;

export function createLeaveStaffAccess(options: LeaveStaffAccessOptions): LeaveStaffAccess {
  const { store, ending, beforeAccessCheck } = options;
  return async (session, named) => {
    const now = options.now();
    beforeAccessCheck?.(now);
    if (named !== undefined) {
      const running = store.peek(session);
      if (running !== null && nameOfStaffAccess(running) !== named) return 'other_access';
    }
    const ended = store.endSession(session, now);
    if (ended === null) return 'not_active';
    // Wirft nie: Ein Ende, das sich nicht schreiben lässt, meldet die Ende-Stelle selbst.
    await ending.end(ended, 'left');
    return 'left';
  };
}
