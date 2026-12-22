import {
  checkOperatorSession,
  createOperatorSessions,
  type OperatorSession,
  type OperatorSessions,
  type OperatorSessionsDeps,
} from '@fluvo/core/operator-auth';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';

// Sitzungspruefung des Betreiber-Bereichs (ADR 0071 Punkt 2) als eigener Baustein. `routes.ts` haengt
// `requireOperatorSession` einmal als `onRequest` an seinen geschuetzten Teil; jeder Bereich, der sich dort ueber
// `OPERATOR_AREAS` einhaengt, ist damit geschuetzt, ohne die Pruefung selbst zu kennen. Ohne gueltige Sitzung antwortet
// sie 401, der Weg laeuft nicht. Sonst kennt der Weg das Konto ueber `operatorSessionOf`. Token und Konto stehen in
// keiner Logzeile und keiner Antwort.

// Die Sitzung ist ein Zufallswert nur in diesem Cookie; der Server haelt nur ihren Hash im Arbeitsspeicher.
export const OPERATOR_COOKIE_NAME = '__Host-flovu_operator';

export function operatorSessionToken(request: FastifyRequest): string | undefined {
  const token = request.cookies[OPERATOR_COOKIE_NAME];
  return token === undefined || token === '' ? undefined : token;
}

export type { OperatorSessions };

// Der eine Speicher der Betreiber-Sitzungen einer App. Die Einhaengestelle legt ihn an, damit sie das Ende einer
// Sitzung ohne Abmelden (`onSessionGone`) mit dem Zugriff auf den Betrieb eines Restaurants verbinden und ihn im
// Aufraeum-Takt durchsehen kann; sie importiert vom Betreiber-Code nur diesen Ordner.
export function createOperatorSessionStore(deps: OperatorSessionsDeps): OperatorSessions {
  return createOperatorSessions(deps);
}

// Gilt das Konto noch, und sind die Zugangsdaten noch dieselben wie zum genannten Stand?
export type OperatorAccountCheck = (accountId: string, credentialsMark: string) => Promise<boolean>;

// Die Kontopruefung je Anfrage: die an der Kontozeile, oder ihr Ersatz fuer Tests ohne Datenbank. Dieselbe prueft die
// Betreiber-Sitzung und, von der Einhaengestelle weitergereicht, die Zugriffs-Sitzung im Betrieb eines Restaurants
// (ADR 0075 Nachtrag 2026-12-14 Punkt 5).
export function operatorAccountCheck(replacement?: OperatorAccountCheck): OperatorAccountCheck {
  return replacement ?? checkOperatorSession;
}

export interface OperatorSessionGuardOptions {
  readonly sessions: OperatorSessions;
  readonly now: () => Date;
  // Ersetzbar fuer Tests ohne Datenbank; sonst die Pruefung an der Kontozeile.
  readonly checkSession?: OperatorAccountCheck;
  // Gerufen, wenn die Pruefung eine Sitzung verwirft: Was am Konto dieser Sitzung haengt, endet mit ihr.
  readonly onSessionEnded?: OperatorSessionEnded;
}

// Darf warten: Die Einhaengestelle schreibt darin das Ende eines Zugriffs ins Betreiber-Protokoll, und das soll
// stehen, bevor die ausloesende Anfrage beantwortet ist.
export type OperatorSessionEnded = (accountId: string) => void | Promise<void>;

// Meldet das Ende einer Betreiber-Sitzung an den Rueckruf. Er gehoert nicht zur Sitzung selbst: Wirft er, bleiben
// Antwort und Protokoll-Eintrag des Aufrufers, wie sie sind. In der Logzeile steht nur die Art des Fehlers, weil
// seine Meldung das Konto nennen koennte.
export async function notifySessionEnded(
  log: FastifyBaseLogger,
  onSessionEnded: OperatorSessionEnded | undefined,
  accountId: string,
): Promise<void> {
  try {
    await onSessionEnded?.(accountId);
  } catch (error) {
    log.error(
      {
        event: 'operator.session_end_callback_failed',
        errorType: error instanceof Error ? error.name : typeof error,
      },
      'operator session: end-of-session callback failed',
    );
  }
}

// Sitzung aus dem Arbeitsspeicher, dann die Kontozeile: abgeschaltet, gesperrt oder Zugang neu gesetzt beendet sie.
// Eine so beendete Sitzung faellt sofort aus dem Speicher, damit sie nichts mehr belegt und nichts sie wiederbelebt.
async function liveOperatorSession(
  options: OperatorSessionGuardOptions,
  token: string | undefined,
  log: FastifyBaseLogger,
): Promise<OperatorSession | null> {
  if (token === undefined) return null;
  const session = options.sessions.resolve(token, options.now());
  if (session === null) return null;
  const check = operatorAccountCheck(options.checkSession);
  if (await check(session.accountId, session.credentialsMark)) return session;
  options.sessions.end(token);
  await notifySessionEnded(log, options.onSessionEnded, session.accountId);
  return null;
}

// Die geprueften Sitzungen je Anfrage, ohne die Anfrage-Typen von Fastify zu erweitern. Faellt mit der Anfrage weg.
const checkedSessions = new WeakMap<FastifyRequest, OperatorSession>();

export function requireOperatorSession(options: OperatorSessionGuardOptions) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    const session = await liveOperatorSession(options, operatorSessionToken(request), request.log);
    if (session === null) return reply.code(401).send({ error: 'unauthorized' });
    checkedSessions.set(request, session);
    return undefined;
  };
}

// Das Konto der Anfrage, fuer Wege hinter `requireOperatorSession`. Ohne die Pruefung davor ist das ein Fehler im
// Betreiber-Code, kein erwartbarer Fall.
export function operatorSessionOf(request: FastifyRequest): OperatorSession {
  const session = checkedSessions.get(request);
  if (session === undefined) {
    throw new Error('operatorSessionOf: route is not behind requireOperatorSession');
  }
  return session;
}
