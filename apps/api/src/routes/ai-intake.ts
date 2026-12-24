import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { readAiIntakeState, setAiIntake } from '@fluvo/module-voice';
import { withTenant } from '@fluvo/db';
import {
  SetAiIntakeBodySchema,
  type AiIntakeReadResponse,
  SetAiIntakeResponseSchema,
  AiIntakeReadResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// KI-Annahme (FA-13, Q15): den Zustand zur Uhr des Servers lesen (`GET /api/ai-intake`, Antwort
// `AiIntakeReadResponseSchema` mit dieser Uhrzeit) und den Schalter umlegen (`PUT`, Body `SetAiIntakeBodySchema`,
// Antwort `SetAiIntakeResponseSchema`). Inhaber und Annahme duerfen beides; die Annahme merkt im Betrieb als Erste,
// dass die KI nicht mehr abnehmen soll. Tenant, Akteur und Rolle kommen nur aus der Sitzung; der strikte Body kennt
// diese Felder nicht, ein mitgeschicktes ist 400. Die Zugriffs-Sitzung des Betreibers liest nur, weil die Route das
// Schreiben nicht freischaltet. Ausschalten ist der Notausschalter: Lesen oder Einschalten duerfen es nie aussperren,
// darum hat es einen eigenen, grosszuegigen Topf, den nur ein gueltiges Ausschalten verbraucht.

export interface AiIntakeRoutesOptions {
  readonly deps: ApiDeps;
  // Lesen, Einschalten und jeder ungueltige Body. Eigene Instanz: Das Budget der uebrigen Pflege bremst den Schalter
  // nicht und umgekehrt.
  readonly throttle: KeyedThrottle;
  // Nur das gueltige Ausschalten, eigene Instanz.
  readonly switchOffThrottle: KeyedThrottle;
}

// Vor der Body-Pruefung, damit andere Rollen nichts ueber die Body-Form erfahren.
const requireOwnerOrAnnahme: preHandlerAsyncHookHandler = async (request, reply) => {
  const role = authOf(request).role;
  if (role !== 'owner' && role !== 'annahme') {
    await reply.code(403).send({ error: 'forbidden' });
  }
};

function isSwitchOff(request: FastifyRequest): boolean {
  return (
    request.method === 'PUT' &&
    SetAiIntakeBodySchema.safeParse(request.body).data?.enabled === false
  );
}

export const aiIntakeRoutes: FastifyPluginAsync<AiIntakeRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwnerOrAnnahme);
  const throttled = throttlePreHandler(
    opts.throttle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.ai_intake',
  );
  const switchOffThrottled = throttlePreHandler(
    opts.switchOffThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.ai_intake_off',
  );
  app.addHook('preHandler', async function throttleByKind(request, reply) {
    const handler = isSwitchOff(request) ? switchOffThrottled : throttled;
    return handler.call(this, request, reply);
  });

  // Das Modul prueft die Lese-Form schon; eine Abweichung ist unerwartet und wirft.
  app.get('/ai-intake', async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    const state = await withTenant(auth.tenantId, (tx) => readAiIntakeState(tx, now));
    const response: AiIntakeReadResponse = { state, server_time: now.toISOString() };
    return reply.code(200).send(checkReply(AiIntakeReadResponseSchema, response));
  });

  app.put('/ai-intake', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetAiIntakeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [SetAiIntakeResponseSchema], (tx) =>
      setAiIntake(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
