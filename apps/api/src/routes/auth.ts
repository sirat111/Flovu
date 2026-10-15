import type { FastifyPluginAsync } from 'fastify';
import { signIn, signOut } from '@fluvo/core';
import { SignInBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { COOKIE_NAME } from '../plugins/auth.js';

// Anmeldung (ADR 0025): falscher PIN, unbekannte Person und unbekanntes Geraet ergeben dasselbe
// generische 401, damit nichts ueber Existenz verraten wird. PIN und Token erscheinen in keiner Antwort.

// Beim Loeschen dieselben Attribute, damit der Browser das richtige Cookie trifft.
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
    // Einzige Stelle, an der das Sitzungs-Token das System verlaesst — nur im HttpOnly-Cookie, nie im Body.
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
