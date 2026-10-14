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

// Einladungs-Routen (AP-027, Plan B4; ADR 0026 Teilentscheidung 2/4/5/6/7 und Nachtrag N1).
//  - `POST /invitations` → createInvitation. GENAU EIN Weg: der Betreiber-Schluessel im Header
//    `X-Operator-Key`. Falsch, leer, zu kurz, mehrfach gesendet, unkonfiguriert oder fehlend → 401 —
//    auch mit einer gueltigen owner-Sitzung (kein Rueckfall auf das Cookie). `tenant_id` im Body ist
//    PFLICHT (es gibt noch keine Inhaber-Sitzung — die ERSTE Einladung eines Tenants), Akteur `system`.
//    Der Schluessel wird VOR dem Body geprueft: ohne Betreiber-Recht keine Auskunft ueber die Body-Form.
//    ADR 0026 N1 / security-reviewer R2: der fruehere owner-Sitzungs-Weg ist entfernt. Unter N1 (genau ein
//    Inhaber) haette er nur noch den Inhaber-SELBSTreset bewirkt — und der ist laut N1 ausschliesslich dem
//    Betreiber vorbehalten: eine gekaperte Inhaber-Sitzung haette sich sonst per Einladung einen neuen
//    Code und ein neues Geraet geben und das Restaurant dauerhaft uebernehmen koennen.
//    Erfolg → 201 `{ invitation_id, user_id, token, delivery }` — der Klartext-Token NUR hier, einmalig.
//    Danach geht der Link an den `MailProvider` (Pilot: Null-Adapter → `delivery: 'manual'`). Der Versand
//    ist vom 201 ENTKOPPELT (Review AP-027, SFH-S1): wirft der Adapter oder antwortet er nicht binnen
//    `mailTimeoutMs`, bleibt die Einladung ausgestellt und die Antwort 201 mit `delivery: 'failed'` — der
//    Token geht nie verloren, der Betreiber gibt den Link dann selbst weiter.
//    Ein `owner_setup` ohne `user_id`, obwohl der Tenant schon einen Inhaber hat → 409 `owner_exists`
//    (Sirat 2026-10-13: genau ein Inhaber je Restaurant); unbekannter Tenant → 404.
//  - `POST /invitations/redeem` → redeemInvitation. OEFFENTLICH (kein `requireSession`), Token im BODY
//    (nie in der URL). Body `{ token, pin, device_label? }` strict → 200 `{ device_id, user_id,
//    device_token }`, KEIN Cookie: das Einloesen meldet nicht an. Unbekannt/verbraucht/abgelaufen → EIN
//    generischer 409 `invitation_invalid` (Default-Zweig in `http-result.ts`; das Kern-Ergebnis traegt
//    nur den Code, keine IDs). Token/PIN tauchen in keiner Antwort und keinem Fehler auf.

// Platzhalter-Link fuer den Versand (Pilot): Die Einloese-Seite existiert noch nicht; der Token steht im
// FRAGMENT, damit er nie als Query an einen Server geht (ADR 0026 Teilentscheidung 7). Der Link ist das
// Geheimnis — er wird nie geloggt.
function invitationLink(token: string): string {
  return `/einladung#${token}`;
}

export interface InvitationRoutesOptions {
  readonly deps: ApiDeps;
  readonly mail: MailProvider;
}

// Versand ueber den Port, vom Ergebnis der Route entkoppelt: Ein werfender ODER haengender Adapter wird
// zum typisierten `failed` — die Einladung existiert bereits, der Token steht in der Antwort. Die Frist
// (`Promise.race` gegen einen Timer, security-reviewer R2) verhindert, dass ein nicht antwortender
// Mail-Dienst die Antwort unbegrenzt aufhaelt; der Timer wird in jedem Fall aufgeraeumt. Nichts wird
// geloggt (der Link ist das Geheimnis; ein Logger ohne Personendaten ist noch nicht konfiguriert).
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
    // Erwartbarer Betriebsfall (Mail-Dienst nicht erreichbar): typisiert statt 500, s. o.
    return 'failed';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export const invitationRoutes: FastifyPluginAsync<InvitationRoutesOptions> = async (app, opts) => {
  const mailTimeoutMs = opts.deps.mailTimeoutMs ?? DEFAULT_MAIL_TIMEOUT_MS;

  app.post('/invitations', async (request, reply) => {
    // Betreiber-Schluessel: VOR dem Body pruefen — ohne Betreiber-Recht keine Auskunft ueber die
    // Body-Form. Eine mitgeschickte Sitzung spielt keine Rolle (ADR 0026 N1).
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
    // Versand ueber den Port (Pilot: Null-Adapter). Nutzlast nur IDs + Link — keine E-Mail, kein Name.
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
