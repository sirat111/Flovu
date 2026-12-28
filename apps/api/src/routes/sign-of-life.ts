import { recordIntakeSignOfLife } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { SignOfLifeResponseSchema, type SignOfLifeResponse } from '@fluvo/schemas';
import type { FastifyPluginAsync } from 'fastify';
import type { ApiDeps } from '../deps.js';
import { checkReply } from '../http-result.js';
import { deviceThrottleKey, requireStaff, staffAuthOf } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

export interface SignOfLifeRoutesOptions {
  readonly deps: ApiDeps;
  // Eigenes Budget: Ein Tablet, das sein Lesebudget ausschoepft, darf fuer die Telefon-KI nicht still werden.
  readonly throttle: KeyedThrottle;
}

// Lebenszeichen des Annahme-Tablets. Nur mit angemeldeter Person: Der Betreiber im Betrieb (ADR 0075) hat kein Geraet
// und haelt die Annahme nicht besetzt. Restaurant und Geraet kommen aus der Sitzung, einen Body liest die Route nicht.
export const signOfLifeRoutes: FastifyPluginAsync<SignOfLifeRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireStaff);
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.sign_of_life'),
  );

  app.post('/devices/sign-of-life', async (request, reply) => {
    const { tenantId, deviceId } = staffAuthOf(request);
    const counts = await withTenant(tenantId, (tx) =>
      recordIntakeSignOfLife(tx, { deviceId }, opts.deps),
    );
    const body: SignOfLifeResponse = { counts };
    return reply.code(200).send(checkReply(SignOfLifeResponseSchema, body));
  });
};
