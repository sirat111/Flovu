import type {
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import { listPeopleForDevice, signIn, signOut, SESSION_LIFETIME_MS } from '@fluvo/core';
import { hashAuthToken } from '@fluvo/db';
import {
  AuthPeopleBodySchema,
  AuthPeopleResponseSchema,
  SignInBodySchema,
  SignInResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkRejection, checkReply, parseBody, sendOutcome } from '../http-result.js';
import {
  clearStaffAccessCookie,
  COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  STAFF_ACCESS_COOKIE_NAME,
} from '../plugins/auth.js';
import { clearStaffAccessMark } from '../staff-access/access-mark.js';
import type { LeaveStaffAccess } from '../staff-access/leave-access.js';
import { throttlePreHandler, type Throttle } from '../throttle.js';

// Anmeldung (ADR 0025): falscher PIN, unbekannte Person und unbekanntes Geraet ergeben dasselbe
// generische 401, damit nichts ueber Existenz verraten wird. PIN und Token erscheinen in keiner Antwort.
// `POST /auth/login` und `POST /auth/people` sind oeffentlich (vor der Anmeldung) und in zwei Stufen
// gedrosselt (ADR 0036 D2): zuerst je Quell-IP, dann je Hash des Geraete-Tokens; nach der Schwelle 429.

export interface AuthRoutesOptions {
  readonly deps: ApiDeps;
  readonly throttle: Throttle;
  // Stufe je Quell-IP, geteilt mit dem Einloesen von Einladungen.
  readonly throttleByIp: preHandlerAsyncHookHandler;
  // Beendet den Zugriff des Betreibers, der in diesem Browser noch laeuft; fehlt, wenn der Zugriff aus ist.
  readonly leaveStaffAccess?: LeaveStaffAccess;
}

// `device_token` aus dem Body lesen, ohne `as`-Cast: `in`-Pruefung verengt die Form, danach ist das Feld
// `unknown` und wird geprueft. Fehlt es (fehlerhafter Body), wird nicht gedrosselt — die Route lehnt den
// Body ohnehin mit 400 ab; das ist kein Drossel-Fall.
function deviceTokenOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('device_token' in body)) return undefined;
  const token = body.device_token;
  if (typeof token !== 'string' || token.length === 0) return undefined;
  return token;
}

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (app, opts) => {
  // Drossel vor der Verarbeitung: der Schluessel ist der Hash des Geraete-Tokens (nie das Token selbst,
  // nie eine IP). Bei Ueberschreitung 429 ohne Personenbezug und ohne Token; beim globalen Deckel genau
  // eine Warnzeile `throttle.global_cap` je Fenster, ohne Token, Hash, IP oder Name.
  const throttleByDevice = throttlePreHandler(
    opts.throttle,
    (request) => {
      const token = deviceTokenOf(request.body);
      return token === undefined ? undefined : hashAuthToken(token);
    },
    opts.deps.now,
    'throttle',
  );
  // Die Stufe je Quell-IP steht vorn: Eine Flut mit immer neuen, unbekannten Token liefe an der Drossel je
  // Token vorbei und verbrauchte deren Deckel ueber alle Geraete — damit waere die Anmeldung aller
  // Restaurants gesperrt. So endet sie vor Token-Hash, Datenbank und geteiltem Deckel.
  const preHandler = [opts.throttleByIp, throttleByDevice];

  // Wer sich in diesem Browser als Person an- oder abmeldet, verlaesst den Zugriff des Betreibers (ADR 0075 Nachtrag
  // 2026-12-25): Er endet am Server und in beiden Protokollen als verlassen, nicht erst mit seinem Leerlauf. Nur nach
  // einer gueltigen Anmeldung; ein falscher PIN beendet nichts.
  async function endStaffAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const session = request.cookies[STAFF_ACCESS_COOKIE_NAME];
    if (session !== undefined) await opts.leaveStaffAccess?.(session);
    clearStaffAccessCookie(request, reply);
    clearStaffAccessMark(request, reply);
  }

  app.post('/auth/login', { preHandler }, async (request, reply) => {
    const body = await parseBody(SignInBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await signIn(
      { deviceToken: body.device_token, userId: body.user_id, pin: body.pin },
      opts.deps,
    );
    if (!result.ok) {
      await sendOutcome(reply, checkRejection(result));
      return reply;
    }
    // Vor dem Cookie geprueft: Verletzt die Antwort ihr Schema, bekommt der Browser keine Sitzung.
    const checked = {
      data: checkReply(SignInResponseSchema, { user_id: result.user_id, role: result.role }),
    };
    // Dauerhaftes Cookie (ADR 0037 D3): `maxAge` = Lebensdauer der frischen Sitzung. Die Sitzung wird
    // JETZT angelegt und laeuft `created_at + SESSION_LIFETIME_MS` ab (ADR 0025 Punkt 5); die
    // verbleibende Frist ist damit die volle Lebensdauer. `maxAge` steht in Sekunden,
    // `SESSION_LIFETIME_MS` in Millisekunden — darum die Umrechnung. Cookie und serverseitige
    // `expires_at` laufen so gemeinsam ab, nie laenger.
    const maxAgeSeconds = SESSION_LIFETIME_MS / 1000;
    // Einzige Stelle, an der das Sitzungs-Token das System verlaesst — nur im HttpOnly-Cookie, nie im Body.
    reply.setCookie(COOKIE_NAME, result.session_token, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: maxAgeSeconds,
    });
    await endStaffAccess(request, reply);
    return reply.code(200).send(checked.data);
  });

  // Personen des Geraete-Restaurants VOR der Anmeldung. Unbekannt/widerrufen/Drucker → 401 generisch.
  app.post('/auth/people', { preHandler }, async (request, reply) => {
    const body = await parseBody(AuthPeopleBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await listPeopleForDevice(body.device_token);
    if (!result.ok) {
      await sendOutcome(reply, checkRejection(result));
      return reply;
    }
    return reply.code(200).send(checkReply(AuthPeopleResponseSchema, { people: result.people }));
  });

  app.post('/auth/logout', async (request, reply) => {
    const token = request.cookies[COOKIE_NAME];
    if (token === undefined) {
      // Ging der Betreiber in diesem Browser hinein, ist das Cookie der Person schon weg; ihr noch offenes Fenster
      // meldet sich trotzdem ab, und danach darf hier kein Zugriff weiterlaufen.
      reply.clearCookie(COOKIE_NAME, SESSION_COOKIE_OPTIONS);
      await endStaffAccess(request, reply);
      return reply.code(401).send({ error: 'unauthorized' });
    }

    // Erst serverseitig beenden, DANN das Cookie loeschen. Bei ok:true wie ok:false (unbekannt/bereits
    // beendet) ist serverseitig keine lebende Sitzung mehr uebrig — ein ungueltiges Cookie zu loeschen
    // ist richtiges Aufraeumen. Nur wenn `signOut` WIRFT, bleibt das Cookie stehen: der Wurf ueberspringt
    // das `clearCookie` nach dem `await`, sodass Client und Sitzungszustand nicht auseinanderlaufen.
    const result = await signOut(token);
    reply.clearCookie(COOKIE_NAME, SESSION_COOKIE_OPTIONS);
    await endStaffAccess(request, reply);
    if (!result.ok) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(204).send();
  });
};
