import {
  OperatorSessionStateSchema,
  type OperatorSignInBody,
} from '@fluvo/schemas/operator-session';
import { readReply } from '@fluvo/schemas/read-reply';

// Die drei Wege der Betreiber-Sitzung (ADR 0071 Punkt 2). Die Sitzung steckt allein im HttpOnly-Cookie; `fetch`
// schickt es an die eigene Herkunft mit (`same-origin`). Nichts hiervon landet im Browser-Speicher, in der Adresse
// oder in der Konsole: Fehler werden als Ergebnis zurückgegeben, nie geloggt.

const SESSION_PATH = '/api/operator/session';
const SIGN_OUT_PATH = '/api/operator/session/end';

// Obergrenze je Anfrage: Ein hängender Server soll die Seite nicht beliebig lange auf „Wird geprüft“ halten. Eine
// Zeitüberschreitung zählt wie ein Netzfehler.
export const REQUEST_TIMEOUT_MS = 15_000;

// `unknown`: Netz oder Server haben nichts Verlässliches gesagt. Niemand gilt dann als angemeldet, eine laufende
// Hülle wird aber auch nicht beendet.
export type SessionCheck = 'signed-in' | 'signed-out' | 'unknown';
// `failed` nur bei einer echten Absage der Angaben (401, 400); `unavailable`, wenn Netz oder Server nichts über die
// Angaben gesagt haben.
export type SignInResult = 'signed-in' | 'failed' | 'throttled' | 'unavailable';
export type SignOutResult = 'signed-out' | 'failed';

interface ServerReply {
  readonly status: number;
  readonly body: unknown;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error: unknown) {
    // Kein JSON: Die Antwort sagt dann inhaltlich nichts.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

// Liest die Antwort samt Body innerhalb der Zeitgrenze. `null` heißt: keine verwertbare Antwort (Netzfehler,
// Zeitüberschreitung oder Abbruch durch den Aufrufer). Auch die Bereiche fragen den Server hierüber.
export async function send(
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<ServerReply | null> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  try {
    const response = await fetch(path, { ...init, credentials: 'same-origin', signal: combined });
    return { status: response.status, body: parseJson(await response.text()) };
  } catch (error: unknown) {
    // Ein Netzfehler oder ein Abbruch ist erwartbar und wird zum Ergebnis; alles andere ist ein Programmfehler. Der
    // Abbruch wird am Signal erkannt, nicht am Fehlertyp: Dessen Klasse stammt je nach Umgebung aus einer anderen
    // Realm und besteht `instanceof` nicht.
    if (error instanceof TypeError || combined.aborted) return null;
    throw error;
  }
}

export async function checkSession(signal?: AbortSignal): Promise<SessionCheck> {
  const reply = await send(SESSION_PATH, { method: 'GET' }, signal);
  if (reply === null) return 'unknown';
  // Nur ein klares 401 beendet eine Sitzung; eine Erfolgsantwort, die keine Sitzung bestätigt, ist unklar.
  if (reply.status === 401) return 'signed-out';
  if (reply.status === 204) return 'signed-in';
  if (reply.status >= 200 && reply.status < 300) {
    return readReply(OperatorSessionStateSchema, reply.body).success ? 'signed-in' : 'unknown';
  }
  return 'unknown';
}

export async function signIn(body: OperatorSignInBody): Promise<SignInResult> {
  const reply = await send(SESSION_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (reply?.status === 204) return 'signed-in';
  // 400: Der Server weist die Eingabe schon der Form nach ab (etwa überlang) — auch das ist eine Absage der Angaben.
  if (reply?.status === 401 || reply?.status === 400) return 'failed';
  // Die Bremse nennt keine Wartezeit.
  if (reply?.status === 429) return 'throttled';
  return 'unavailable';
}

export async function signOut(): Promise<SignOutResult> {
  const reply = await send(SIGN_OUT_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  // 401: Der Server kennt die Sitzung nicht mehr, sie ist also schon beendet.
  if (reply?.status === 204 || reply?.status === 401) return 'signed-out';
  return 'failed';
}
