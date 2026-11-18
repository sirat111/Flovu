import type { SignInArea } from '../app-state';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { PIN_MIN } from '../signin-reducer';

// Warum „Anmelden“ gerade nicht geht, als Satz; `null`, wenn es geht. Ohne Verbindung oder bei gestörtem
// Server kann keine Anmeldung gelingen (Prototyp annahme-anmelden); die Ziffern bleiben bedienbar.
export function connectionBlockedReason(connection: ConnectionStatus): string | null {
  if (connection === 'degraded') {
    return 'Server gestört. Anmelden geht erst wieder, wenn der Server antwortet.';
  }
  return connection === 'offline'
    ? 'Keine Verbindung. Anmelden geht erst wieder mit Internet.'
    : null;
}

export const LOCKED_REASON = 'Anmelden ist gesperrt. In 5 Minuten noch einmal versuchen.';

export function signinBlockedReason(
  connection: ConnectionStatus,
  pin: string,
  locked: boolean,
): string | null {
  const offline = connectionBlockedReason(connection);
  if (offline !== null) return offline;
  if (locked) return LOCKED_REASON;
  return pin.length < PIN_MIN ? `Die PIN hat mindestens ${PIN_MIN} Ziffern.` : null;
}

export const FORGOT_PIN: Record<SignInArea, string> = {
  annahme: 'PIN vergessen: Der Inhaber setzt sie neu.',
  owner: 'PIN vergessen: flovu schickt dir einen neuen Link.',
};
