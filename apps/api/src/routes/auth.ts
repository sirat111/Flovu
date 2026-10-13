import type { FastifyPluginAsync } from 'fastify';
import { signIn, signOut } from '@fluvo/core';
import { SignInBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { COOKIE_NAME } from '../plugins/auth.js';

// Anmelde-/Abmelde-Routen (AP-026, Plan B4; ADR 0025 Punkt 1/3/4/5/8).
//  - `POST /auth/login`  Body `{ device_token, user_id, pin }` strict → 200 setzt das HttpOnly-Cookie
//    `fluvo_session` (Secure, SameSite=Strict, Path=/) und gibt `{ user_id, role, shift_id }` zurueck —
//    OHNE Token. Falscher PIN / unbekannter Nutzer / unbekanntes Geraet → 401 generisch (ununterscheidbar);
//    gesperrt → 423. PIN und Token tauchen in keiner Antwort, keinem Fehler, keinem Log auf.
//  - `POST /auth/logout` → 204, Cookie geloescht, Sitzung danach ungueltig. Ohne/unbekanntes Cookie → 401
//    (das Cookie wird trotzdem geloescht).

// Cookie-Attribute der Sitzung (ADR 0025 Punkt 1). Beim Loeschen dieselben, damit der Browser das
// richtige Cookie trifft.
const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
} as const;

export interface AuthRoutesOptions {
  readonly deps: ApiDeps;
}

export const authRoutes: FastifyPluginAsync<AuthRoutesOptions> = async (app, opts) => {
  app.post('/auth/login', async (request, reply) => {
    const body = await parseBody(SignInBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await signIn(
      { deviceToken: body.device_token, userId: body.user_id, pin: body.pin },
      opts.deps,
    );
    if (!result.ok) {
      await sendOutcome(reply, result);
      return reply;
    }
    // Einzige Stelle, an der das Sitzungs-Token das System verlaesst — nur im HttpOnly-Cookie.
    reply.setCookie(COOKIE_NAME, result.session_token, SESSION_COOKIE_OPTIONS);
    return reply
      .code(200)
      .send({ user_id: result.user_id, role: result.role, shift_id: result.shift_id });
  });

  app.post('/auth/logout', async (request, reply) => {
    const token = request.cookies[COOKIE_NAME];
    reply.clearCookie(COOKIE_NAME, SESSION_COOKIE_OPTIONS);
    if (token === undefined) return reply.code(401).send({ error: 'unauthorized' });

    const result = await signOut(token);
    if (!result.ok) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(204).send();
  });
};
