import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify';
import { createInvitation, redeemInvitation } from '@fluvo/core';
import { hashAuthToken } from '@fluvo/db';
import {
  CreateInvitationOperatorBodySchema,
  RedeemInvitationBodySchema,
  type InvitationDelivery,
  type MailProvider,
  CreateInvitationResponseSchema,
  RedeemInvitationResultSchema,
  CreateInvitationResultSchema,
} from '@fluvo/schemas';
import { DEFAULT_MAIL_TIMEOUT_MS, type ApiDeps } from '../deps.js';
import {
  checkOutcome,
  checkRejection,
  checkReply,
  parseBody,
  sendOutcome,
} from '../http-result.js';
import { invitationLink } from '../invitation-link.js';
import { OPERATOR_KEY_HEADER, operatorKeyMatches } from '../operator-key.js';
import {
  throttlePreHandler,
  type IpThrottle,
  type Throttle,
  type WindowGate,
} from '../throttle.js';

// Einladungen (ADR 0026). `POST /invitations` oeffnet nur der Betreiber-Schluessel, auch eine gueltige
// Inhaber-Sitzung nicht: sonst koennte eine gekaperte Sitzung sich per Einladung einen neuen Code und
// ein neues Geraet geben und das Restaurant dauerhaft uebernehmen.
// `POST /invitations/redeem` ist oeffentlich, der Token steht im Body (nie in der URL). Unbekannt,
// verbraucht und abgelaufen sind ein einziger generischer 409.

export interface InvitationRoutesOptions {
  readonly deps: ApiDeps;
  readonly mail: MailProvider;
  readonly throttle: Throttle;
  // Stufe je Quell-IP, geteilt mit der Anmeldung.
  readonly throttleByIp: preHandlerAsyncHookHandler;
  // Zaehler abgelehnter Betreiber-Schluessel je Quell-IP und die Sperre fuer deren Warnzeile.
  readonly rejectedOperatorKeys: IpThrottle;
  readonly rejectedOperatorKeyWarning: WindowGate;
}

// `token` aus dem Body lesen, ohne Cast. Fehlt er, lehnt die Route den Body mit 400 ab, ohne die Datenbank
// zu beruehren; das ist kein Drossel-Fall.
function invitationTokenOf(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('token' in body)) return undefined;
  const token = body.token;
  if (typeof token !== 'string' || token.length === 0) return undefined;
  return token;
}

// Vom Ergebnis der Route entkoppelt: ein werfender oder haengender Adapter wird zu `failed`, denn die
// Einladung existiert bereits und der Token steht in der Antwort — er geht nie verloren. Nichts wird
// geloggt, weil der Link das Geheimnis ist.
async function deliver(
  mail: MailProvider,
  input: Parameters<MailProvider['sendInvitation']>[0],
  timeoutMs: number,
): Promise<InvitationDelivery> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'failed'>((resolve) => {
    timer = setTimeout(() => resolve('failed'), timeoutMs);
  });
  try {
    return await Promise.race([mail.sendInvitation(input), deadline]);
  } catch {
    // Erwartbarer Betriebsfall (Mail-Dienst nicht erreichbar): typisiert statt 500.
    return 'failed';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const invitationRoutes: FastifyPluginAsync<InvitationRoutesOptions> = async (app, opts) => {
  const mailTimeoutMs = opts.deps.mailTimeoutMs ?? DEFAULT_MAIL_TIMEOUT_MS;

  app.post('/invitations', async (request, reply) => {
    // Vor dem Body pruefen: ohne Betreiber-Recht keine Auskunft ueber die Body-Form.
    if (!operatorKeyMatches(request.headers[OPERATOR_KEY_HEADER])) {
      // Gezaehlt wird erst NACH dem Vergleich und nur die Ablehnung: der richtige Schluessel oeffnet den
      // Weg immer, auch wenn von derselben Adresse gerade jemand durchprobiert. Die Warnzeile traegt nur
      // den Ereignisnamen — weder Adresse noch Schluessel (Regel 8) — und faellt hoechstens einmal je
      // Fenster, damit ein Durchprobieren auffaellt, ohne das Log zu fluten.
      const now = opts.deps.now();
      if (opts.rejectedOperatorKeyWarning.firstInWindow(now)) {
        request.log.warn({ event: 'operator_key.rejected' }, 'operator key rejected');
      }
      const decision = opts.rejectedOperatorKeys.hit(request.ip, now);
      if (!decision.allowed) {
        return reply
          .code(429)
          .header('Retry-After', String(decision.retryAfterSeconds))
          .send({ error: 'too_many_requests' });
      }
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const body = await parseBody(CreateInvitationOperatorBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await createInvitation(
      {
        tenantId: body.tenant_id,
        purpose: body.purpose,
        userId: body.user_id,
        displayName: body.display_name,
        email: body.email,
        actor: 'system',
      },
      opts.deps,
    );
    if (!result.ok) {
      await sendOutcome(reply, checkRejection(result));
      return reply;
    }
    // Vor dem Versand geprueft: Fuer eine Antwort, die nicht hinausgeht, geht auch keine Mail hinaus.
    checkReply(CreateInvitationResultSchema, result);
    // Nutzlast nur IDs und Link — keine E-Mail, kein Name.
    const delivery = await deliver(
      opts.mail,
      { to_user_id: result.user_id, tenant_id: body.tenant_id, link: invitationLink(result.token) },
      mailTimeoutMs,
    );
    await sendOutcome(
      reply,
      checkOutcome({ ...result, delivery }, CreateInvitationResponseSchema),
      201,
    );
    return reply;
  });

  // Dieselbe Drossel wie die Anmeldung (ADR 0050 Punkt 6, ADR 0036 D2): ein geteilter globaler Deckel je
  // Prozess. Schluessel ist der Hash des Tokens, nie der Token. Davor steht wie dort die Stufe je
  // Quell-IP, damit eine Flut mit unbekannten Token den geteilten Deckel nicht verbraucht.
  const throttleByToken = throttlePreHandler(
    opts.throttle,
    (request) => {
      const token = invitationTokenOf(request.body);
      return token === undefined ? undefined : hashAuthToken(token);
    },
    opts.deps.now,
    'throttle',
  );

  const redeemPreHandler = [opts.throttleByIp, throttleByToken];

  app.post('/invitations/redeem', { preHandler: redeemPreHandler }, async (request, reply) => {
    const body = await parseBody(RedeemInvitationBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await redeemInvitation(
      { token: body.token, pin: body.pin, deviceLabel: body.device_label },
      opts.deps,
    );
    await sendOutcome(reply, checkOutcome(result, RedeemInvitationResultSchema));
    return reply;
  });
};
