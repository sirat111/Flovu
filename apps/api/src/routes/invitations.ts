import type { FastifyPluginAsync } from 'fastify';
import { createInvitation, redeemInvitation } from '@fluvo/core';
import {
  CreateInvitationOperatorBodySchema,
  RedeemInvitationBodySchema,
  type InvitationDelivery,
  type MailProvider,
} from '@fluvo/schemas';
import { DEFAULT_MAIL_TIMEOUT_MS, type ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { OPERATOR_KEY_HEADER, operatorKeyMatches } from '../operator-key.js';

// Einladungen (ADR 0026). `POST /invitations` oeffnet nur der Betreiber-Schluessel, auch eine gueltige
// Inhaber-Sitzung nicht: sonst koennte eine gekaperte Sitzung sich per Einladung einen neuen Code und
// ein neues Geraet geben und das Restaurant dauerhaft uebernehmen.
// `POST /invitations/redeem` ist oeffentlich, der Token steht im Body (nie in der URL). Unbekannt,
// verbraucht und abgelaufen sind ein einziger generischer 409.

// Der Token steht im Fragment, damit er nie als Query an einen Server geht.
function invitationLink(token: string): string {
  return `/einladung#${token}`;
}

export interface InvitationRoutesOptions {
  readonly deps: ApiDeps;
  readonly mail: MailProvider;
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
      await sendOutcome(reply, result);
      return reply;
    }
    // Nutzlast nur IDs und Link — keine E-Mail, kein Name.
    const delivery = await deliver(
      opts.mail,
      { to_user_id: result.user_id, tenant_id: body.tenant_id, link: invitationLink(result.token) },
      mailTimeoutMs,
    );
    const response = { ...result, delivery };
    await sendOutcome(reply, response, 201);
    return reply;
  });

  app.post('/invitations/redeem', async (request, reply) => {
    const body = await parseBody(RedeemInvitationBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await redeemInvitation(
      { token: body.token, pin: body.pin, deviceLabel: body.device_label },
      opts.deps,
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
