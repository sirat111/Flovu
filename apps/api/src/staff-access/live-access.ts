import type { StaffAccessEndRecorder } from './access-audit.js';
import type { StaffAccess, StaffAccessStore } from './session-store.js';

// Zugriffs-Sitzung je Anfrage aufloesen (ADR 0075 Punkt 2): erst der Speicher, dann das Betreiber-Konto mit dem Stand
// der Zugangsdaten des Tickets. Die Kontopruefung ist Betreiber-Code und kommt deshalb als Funktion von der
// Einhaengestelle herein (Nachtrag 2026-12-14 Punkt 5). Gilt das Konto nicht mehr, endet die Sitzung sofort: Sie
// belegt nichts mehr, und nichts belebt sie wieder, auch wenn die Pruefung danach wieder gelten wuerde. Ihr Ende
// steht im Betreiber-Protokoll; nur wer sie aus dem Speicher nimmt, schreibt es, bei zwei gleichzeitigen Anfragen
// also eine.

export interface LiveStaffAccessOptions {
  readonly store: StaffAccessStore;
  readonly checkAccount: (accountId: string, credentialsMark: string) => Promise<boolean>;
  readonly recordEnd: StaffAccessEndRecorder;
}

export function liveStaffAccess(options: LiveStaffAccessOptions) {
  return async (session: string, now: Date): Promise<StaffAccess | null> => {
    const live = options.store.resolveForAccountCheck(session, now);
    if (live === null) return null;
    if (await options.checkAccount(live.access.accountId, live.credentialsMark)) return live.access;
    const ended = options.store.endSession(session);
    if (ended !== null) await options.recordEnd(ended);
    return null;
  };
}
