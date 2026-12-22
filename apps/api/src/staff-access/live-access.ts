import type { StaffAccessEndRecorder } from './access-audit.js';
import type { BeforeAccessCheck } from './before-access-check.js';
import type { StaffAccess, StaffAccessStore } from './session-store.js';

// Zugriffs-Sitzung je Anfrage aufloesen (ADR 0075 Punkt 2): erst der Speicher, dann das Betreiber-Konto mit dem Stand
// der Zugangsdaten des Tickets. Die Kontopruefung ist Betreiber-Code und kommt deshalb als Funktion von der
// Einhaengestelle herein (Nachtrag 2026-12-14 Punkt 5). Gilt das Konto nicht mehr, endet die Sitzung sofort: Sie
// belegt nichts mehr, und nichts belebt sie wieder, auch wenn die Pruefung danach wieder gelten wuerde. Ihr Ende
// steht im Betreiber-Protokoll; nur wer sie aus dem Speicher nimmt, schreibt es, bei zwei gleichzeitigen Anfragen
// also eine. Eine Anfrage, die schon im Handler ist, wenn der Zugriff endet, laeuft noch zu Ende.

export interface LiveStaffAccessOptions {
  readonly store: StaffAccessStore;
  readonly checkAccount: (accountId: string, credentialsMark: string) => Promise<boolean>;
  readonly recordEnd: StaffAccessEndRecorder;
  // Uhr beim Herausnehmen: Die Kontopruefung kann dauern, und eine Sitzung, die inzwischen abgelaufen ist, endet mit
  // `expired`.
  readonly now: () => Date;
  // Laeuft vor dem Nachschlagen mit der Uhr der Anfrage (siehe `BeforeAccessCheck`): Ist die Betreiber-Sitzung inzwischen
  // still abgelaufen, ist der Zugriff danach nicht mehr im Speicher und die Anfrage wird abgewiesen wie bei jedem
  // beendeten Zugriff. Wirft nicht; die Einhaengestelle reicht ihn mit `guardBeforeAccessCheck` herein.
  readonly beforeAccessCheck?: BeforeAccessCheck;
}

export function liveStaffAccess(options: LiveStaffAccessOptions) {
  return async (session: string, now: Date): Promise<StaffAccess | null> => {
    options.beforeAccessCheck?.(now);
    const live = options.store.resolveForAccountCheck(session, now);
    if (live === null) return null;
    if (await options.checkAccount(live.access.accountId, live.credentialsMark)) {
      // Waehrend der Pruefung kann ein anderer Weg die Sitzung beendet und ihr Ende geschrieben haben (Herunterfahren,
      // Takt, Verdraengen, Ende der Betreiber-Sitzung). Dann handelt diese Anfrage nicht mehr als Zugriff. Geprueft wird
      // nur, ob sie noch da ist, nicht ihr Ablauf: Den hat `resolveForAccountCheck` vor der Pruefung entschieden.
      return options.store.isStored(session) ? live.access : null;
    }
    const ended = options.store.endSession(session, options.now());
    if (ended !== null) await options.recordEnd(ended);
    return null;
  };
}
