import {
  checkOperatorSession,
  type OperatorSession,
  type OperatorSessions,
} from '@fluvo/core/operator-auth';
import type { FastifyReply, FastifyRequest } from 'fastify';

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

export interface OperatorSessionGuardOptions {
  readonly sessions: OperatorSessions;
  readonly now: () => Date;
  // Ersetzbar fuer Tests ohne Datenbank; sonst die Pruefung an der Kontozeile.
  readonly checkSession?: (accountId: string, credentialsMark: string) => Promise<boolean>;
}

// Sitzung aus dem Arbeitsspeicher, dann die Kontozeile: abgeschaltet, gesperrt oder Zugang neu gesetzt beendet sie.
// Eine so beendete Sitzung faellt sofort aus dem Speicher, damit sie nichts mehr belegt und nichts sie wiederbelebt.
async function liveOperatorSession(
  options: OperatorSessionGuardOptions,
  token: string | undefined,
): Promise<OperatorSession | null> {
  if (token === undefined) return null;
  const session = options.sessions.resolve(token, options.now());
  if (session === null) return null;
  const check = options.checkSession ?? checkOperatorSession;
  if (await check(session.accountId, session.credentialsMark)) return session;
  options.sessions.end(token);
  return null;
}

// Die geprueften Sitzungen je Anfrage, ohne die Anfrage-Typen von Fastify zu erweitern. Faellt mit der Anfrage weg.
const checkedSessions = new WeakMap<FastifyRequest, OperatorSession>();

export function requireOperatorSession(options: OperatorSessionGuardOptions) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    const session = await liveOperatorSession(options, operatorSessionToken(request));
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
