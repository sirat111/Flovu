import type { OperatorSessionInfo, SessionInfo, SessionResponse } from '@fluvo/schemas';
import type { GetSessionResult } from '../api/auth';

// Die Sitzung des Betreibers im Betrieb (ADR 0075) hat keine Person; nur sie trägt `access`.
export function isOperatorSession(session: SessionResponse): session is OperatorSessionInfo {
  return 'access' in session && session.access === 'operator';
}

// Marke der Einträge im Verlauf des Inhaber-Bereichs: der Beginn der Anmeldung bzw. des Zugriffs.
export function sessionStartOf(session: SessionResponse): string {
  return isOperatorSession(session) ? session.access_started_at : session.signed_in_at;
}

// Wer im Kopf und in der Leiste steht.
export const OPERATOR_NAME = 'Betreiber-Zugriff';

export function displayNameOf(session: SessionResponse): string {
  return isOperatorSession(session) ? OPERATOR_NAME : session.user.display_name;
}

// Antwort der Sitzungsabfrage mit dem Betreiber als eigener Art, damit jede Stelle beide Fälle ausdrücklich behandelt.
export type SessionCheck =
  | Exclude<GetSessionResult, { readonly status: 'ok' }>
  | { readonly status: 'ok'; readonly session: SessionInfo }
  | { readonly status: 'operator'; readonly session: OperatorSessionInfo };

export function sessionCheckOf(result: GetSessionResult): SessionCheck {
  if (result.status !== 'ok') return result;
  const { session } = result;
  return isOperatorSession(session) ? { status: 'operator', session } : { status: 'ok', session };
}
