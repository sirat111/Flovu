import {
  createOperatorSessions,
  createPasswordPauses,
  type OperatorSignInResult,
  signInOperator,
  signOutOperator,
  verifyOperatorPassword,
  verifyTotpCode,
} from '@fluvo/core/operator-auth';
import {
  type OperatorSessionState,
  OperatorSignInBodySchema,
  type ServerErrorKind,
  OperatorSessionStateSchema,
} from '@fluvo/schemas';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { checkReply } from '../http-result.js';
import type { ErrorReportPoint } from '../error-report/point.js';
import { billingDetailsArea } from './areas/billing-details.js';
import { contractArea } from './areas/contract.js';
import { customersArea } from './areas/customers.js';
import { priceListArea } from './areas/price-list.js';
import type { OperatorAreaOptions, OperatorAreaPlugin } from './areas/types.js';
import { reportOperatorLocked, reportTotpKeyMismatch } from './credential-reports.js';
import { createCustomerAccess, type CustomerAccessOptions } from './customer-access.js';
import { createIpThrottle, createWindowGate, ipThrottleKey } from '../throttle.js';
import { isLocalOperatorName, isOperatorHost, sendNotFound } from './host-split.js';
import {
  notifySessionEnded,
  OPERATOR_COOKIE_NAME,
  type OperatorAccountCheck,
  type OperatorSessionEnded,
  type OperatorSessions,
  operatorSessionToken,
  requireOperatorSession,
} from './session-guard.js';
import {
  createCheckSlot,
  createFailureCap,
  OPERATOR_SIGN_IN_MAX_SOURCES,
  type OperatorSignInLimits,
} from './sign-in-limits.js';

// Wege des Betreiber-Bereichs unter `/api/operator` (ADR 0071 Punkt 2 bis 4): anmelden in einem Schritt mit Kontoname,
// Passwort und Code, Sitzung pruefen, abmelden. Die Sitzung ist ein Zufallswert nur im Cookie `__Host-flovu_operator`;
// der Server haelt nur ihren Hash im Arbeitsspeicher. Die Pruefung der Sitzung liegt in `session-guard.ts`. Jeder
// Fehlversuch bekommt dieselbe Antwort; den Grund kennt nur das Protokoll. Kontoname, Passwort, Code, Token und
// Herkunft stehen in keiner Logzeile und keiner Antwort.
//
// Konten anlegen, freigeben oder Zugaenge neu setzen gibt es hier nicht: Das koennen nur die Befehle auf dem Server
// (Importregel `operator-account-admin-only-from-commands`).

// Reines Sitzungs-Cookie ohne `Domain`, `Max-Age` und `Expires`: Es endet mit dem Browser, und nach jedem Einspielen
// sind die Sitzungen ohnehin weg. Dieselben Eigenschaften beim Loeschen.
const COOKIE_OPTIONS = { path: '/', httpOnly: true, secure: true, sameSite: 'strict' } as const;

const SIGN_IN_FAILED = { error: 'sign_in_failed' } as const;
const CAP_KIND: ServerErrorKind = 'server.operator_sign_in_cap';
// Warnzeilen hoechstens einmal je Minute, wie die uebrigen Warnungen am Eingang (`proxy.ts`).
const FORBIDDEN_ORIGIN_WARNING_WINDOW_MS = 60_000;

export interface OperatorRoutesOptions {
  readonly host: string;
  // Erwartete Herkunft ganzer Wert, einmal beim Start gebildet (siehe `expectedOrigin`).
  readonly origin: string;
  readonly totpKey: Buffer;
  readonly now: () => Date;
  readonly randomBytes: (size: number) => Buffer;
  readonly limits: OperatorSignInLimits;
  readonly report: ErrorReportPoint;
  // Ersetzbar fuer Tests, die eine laufende Pruefung anhalten; sonst die echte scrypt-Pruefung.
  readonly verifyPassword?: (password: string, stored: string) => Promise<boolean>;
  // Ersetzt die Bereiche aus `OPERATOR_AREAS`; nur fuer Tests, die einen Probe-Bereich einhaengen.
  readonly areas?: readonly OperatorAreaPlugin[];
  // Ersetzt die Kontopruefung je Anfrage; nur fuer Tests ohne Datenbank.
  readonly checkSession?: OperatorAccountCheck;
  // Speicher der Betreiber-Sitzungen, von der Einhaengestelle angelegt (siehe `createOperatorSessionStore`); ohne
  // Angabe ein eigener, fuer Tests, die nur diese Wege einhaengen.
  readonly sessions?: OperatorSessions;
  // Gerufen, wenn eine Betreiber-Sitzung endet (abgemeldet, neu angemeldet oder von der Pruefung verworfen): Der
  // Zugriff des Kontos auf den Betrieb eines Restaurants endet mit ihr (ADR 0075 Punkt 2). Als Rueckruf, damit dieser
  // Ordner den Speicher der Zugriffs-Sitzungen nicht kennt.
  readonly onSessionEnded?: OperatorSessionEnded;
  // Wege der Rechnungsdaten; ohne Angabe aus.
  readonly billingDetails?: boolean;
  // Wege des Vertrags je Kunde; ohne Angabe aus.
  readonly contract?: boolean;
  // Der Weg in den Betrieb eines Kunden (ADR 0075); ohne Angabe gibt es ihn nicht.
  readonly customerAccess?: CustomerAccessOptions;
}

// Alter Name fuer bestehende Tests; neuer Code nimmt `OperatorAreaPlugin` aus `areas/types.ts`.
export type { OperatorAreaPlugin as OperatorArea } from './areas/types.js';

// Hier haengt sich jeder Bereich ein. Seine Wege liegen im geschuetzten Teil unten und bekommen damit Rechnername,
// Herkunft und Sitzung in dieser Reihenfolge geprueft, ohne eigenes Zutun.
export const OPERATOR_AREAS: readonly OperatorAreaPlugin[] = Object.freeze([
  customersArea,
  priceListArea,
  billingDetailsArea,
  contractArea,
]);

export interface OriginSetting {
  readonly host: string;
  readonly port: number;
  // Der Server selbst spricht TLS (eigene Zertifikatsdateien); hinter dem Tuersteher nicht.
  readonly tls: boolean;
  // Betriebsart `proxy`: Ein vertrauter Tuersteher steht davor (ADR 0061).
  readonly proxy: boolean;
  readonly nodeEnv?: string | undefined;
}

// Schema, Betreiber-Name und Port als ein Wert (ADR 0071 Punkt 2 „CSRF“ mit Nachtrag 2026-12-09): grundsaetzlich
// `https`. `http` nur, wenn alle vier Bedingungen zugleich gelten: kein eigenes TLS, kein Tuersteher davor, ein lokaler
// Betreiber-Name und nicht `production`. Beim Standard-Port des Schemas ohne Port, sonst mit, denn dann traegt
// `Origin` den Port mit.
export function expectedOrigin(setting: OriginSetting): string {
  const plain =
    !setting.tls &&
    !setting.proxy &&
    isLocalOperatorName(setting.host) &&
    setting.nodeEnv !== 'production';
  const scheme = plain ? 'http' : 'https';
  const standardPort = plain ? 80 : 443;
  return setting.port === standardPort
    ? `${scheme}://${setting.host}`
    : `${scheme}://${setting.host}:${setting.port}`;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isJson(contentType: string | undefined): boolean {
  return (contentType ?? '').split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}

// Strenge Herkunftspruefung (ADR 0071 Punkt 2): Restaurant- und Betreiber-Name sind fuer den Browser dieselbe Site,
// `SameSite=Strict` schuetzt hier also nicht. Jede Anfrage ausser GET und HEAD braucht genau die erwartete Herkunft,
// kein `Sec-Fetch-Site` ausser `same-origin` und JSON. Es gibt keinen Aufruf von Server zu Server ohne `Origin`.
// Eine Ablehnung faellt im Protokoll auf (falsch eingestellter Name oder Port, oder ein Versuch von fremder Seite),
// hoechstens einmal je Fenster und ohne Herkunft, Rechnername oder Adresse.
function strictOriginCheck(origin: string, now: () => Date) {
  const refusedWarning = createWindowGate(FORBIDDEN_ORIGIN_WARNING_WINDOW_MS);
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined;
    const fetchSite = firstHeader(request.headers['sec-fetch-site']);
    if (
      firstHeader(request.headers.origin) !== origin ||
      (fetchSite !== undefined && fetchSite !== 'same-origin')
    ) {
      if (refusedWarning.firstInWindow(now())) {
        request.log.warn(
          { event: 'operator.forbidden_origin' },
          'operator area: write request from a foreign origin refused',
        );
      }
      return reply.code(403).send({ error: 'forbidden_origin' });
    }
    if (!isJson(firstHeader(request.headers['content-type']))) {
      return reply.code(415).send({ error: 'unsupported_media_type' });
    }
    return undefined;
  };
}

export const operatorRoutes: FastifyPluginAsync<OperatorRoutesOptions> = async (app, opts) => {
  const sessions = opts.sessions ?? createOperatorSessions({ randomBytes: opts.randomBytes });
  const pauses = createPasswordPauses();
  const perSource = createIpThrottle({
    limit: opts.limits.perSourceLimit,
    windowMs: opts.limits.windowMs,
    maxKeys: OPERATOR_SIGN_IN_MAX_SOURCES,
  });
  const failureCap = createFailureCap(opts.limits.failureCap, opts.limits.windowMs);
  const checkSlot = createCheckSlot();
  const verifyPassword = opts.verifyPassword ?? verifyOperatorPassword;

  // Zweite Sicherung neben der Aufteilung am Eingang: Auch eine anders kodierte Schreibweise des Pfads, die der
  // Router hierher fuehrt, antwortet unter einem fremden Namen wie ein unbekannter Weg.
  app.addHook('onRequest', async (request, reply) => {
    if (!isOperatorHost(request, opts.host)) return sendNotFound(reply);
    return undefined;
  });
  app.addHook('onRequest', strictOriginCheck(opts.origin, opts.now));

  // Die Herkunftspruefung verlangt JSON auch beim Abmelden, das keinen Inhalt braucht. Ein leerer Body gilt hier als
  // „kein Inhalt“ statt als kaputtes JSON (sonst 400 vor dem Abmelden); alles andere liest Fastifys eigener Parser mit
  // seinem Schutz gegen `__proto__` und `constructor`. Nur in diesem Bereich, die Restaurant-Wege bleiben unberuehrt.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    // `parseAs: 'string'` liefert Text; der Typ von Fastify laesst trotzdem einen Buffer zu.
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text === '') {
      done(null, undefined);
      return;
    }
    // Fastifys eigener JSON-Parser antwortet allein ueber `done` und gibt kein Promise zurueck.
    void parseJson(request, text, done);
  });

  const tooMany = (reply: FastifyReply): FastifyReply =>
    reply.code(429).send({ error: 'too_many_requests' });

  app.post('/session', async (request, reply) => {
    const body = OperatorSignInBodySchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'bad_request' });
    const now = opts.now();
    // Herkunft fuer Bremse und weiche Sperre: IPv4-Adresse, bei IPv6 das /64-Netz. Nur Schluessel im Speicher.
    const sourceKey = ipThrottleKey(request.ip);
    const source = perSource.hit(request.ip, now);
    if (!source.allowed) {
      reply.header('Retry-After', String(source.retryAfterSeconds));
      return tooMany(reply);
    }
    if (failureCap.isReached(now)) return tooMany(reply);
    if (!checkSlot.tryTake()) return tooMany(reply);
    let result: OperatorSignInResult;
    try {
      result = await signInOperator(
        { ...body.data, sourceKey },
        {
          now: opts.now,
          totpKey: opts.totpKey,
          pauses,
          verifyPassword,
          verifyCode: verifyTotpCode,
        },
      );
    } finally {
      checkSlot.release();
    }
    if (!result.ok) {
      // Ein Schluessel, der das Geheimnis nicht oeffnet: Logzeile und Meldung mit der eigenen Fehlerklasse, ohne Konto
      // und Herkunft. Die Antwort bleibt dieselbe wie bei jedem Fehlversuch, sonst verriete sie vorhandene Kontonamen.
      if (result.reason === 'totp_key_mismatch') {
        reportTotpKeyMismatch(request, opts.report);
      }
      // Eintritt der harten Sperre: eine Meldung an den Waechter, ohne Konto und Herkunft. Die Antwort bleibt dieselbe
      // wie bei jedem Fehlversuch.
      if ('lockedNow' in result) {
        reportOperatorLocked(request, opts.report);
      }
      if (failureCap.recordFailure(now)) {
        request.log.warn(
          { event: 'operator.sign_in_cap' },
          'operator sign-in: failure cap reached',
        );
        opts.report.server(CAP_KIND, null, {
          route: request.routeOptions.url ?? 'unmatched',
          errorType: 'failure_cap_reached',
        });
      }
      return reply.code(401).send(SIGN_IN_FAILED);
    }
    // Bringt der Browser schon eine Sitzung mit, endet sie, bevor die neue beginnt: Ein Cookie, das vor der Anmeldung
    // im Browser lag, taugt danach nicht mehr. Lebte sie noch, ist ihr Konto bekannt und ihr Ende wird gemeldet wie
    // beim Abmelden; es kann ein anderes Konto sein als das eben angemeldete.
    const previous = operatorSessionToken(request);
    if (previous !== undefined) {
      const ended = sessions.resolve(previous, opts.now());
      sessions.end(previous);
      if (ended !== null) {
        await notifySessionEnded(request.log, opts.onSessionEnded, ended.accountId);
      }
    }
    const token = sessions.start(result, opts.now());
    reply.setCookie(OPERATOR_COOKIE_NAME, token, COOKIE_OPTIONS);
    return reply.code(204).send();
  });

  // Abmelden nur ueber POST: Ein GET liesse sich von jeder Seite ausloesen.
  app.post('/session/end', async (request, reply) => {
    const token = operatorSessionToken(request);
    const session = token === undefined ? null : sessions.resolve(token, opts.now());
    if (token !== undefined) sessions.end(token);
    reply.clearCookie(OPERATOR_COOKIE_NAME, COOKIE_OPTIONS);
    if (session === null) return reply.code(401).send({ error: 'unauthorized' });
    await notifySessionEnded(request.log, opts.onSessionEnded, session.accountId);
    await signOutOperator(session.accountId);
    return reply.code(204).send();
  });

  // Geschuetzter Teil: Jeder Weg hier und in jedem eingehaengten Bereich verlangt eine Sitzung. Die beiden Pruefungen
  // oben (`onRequest`) erbt er und laufen vorher; die Sitzung prueft ein eigener `onRequest` danach, also noch bevor
  // ein Body gelesen und gegen ein Schema geprueft wird: Ohne Sitzung gibt es 401, nie eine Schema-Meldung mit
  // Feldnamen. Das Cookie liest `@fastify/cookie` schon in seinem `onRequest` am Wurzel-Server. Nur Anmelden und
  // Abmelden liegen ausserhalb.
  const areas = opts.areas ?? OPERATOR_AREAS;
  const areaOptions: OperatorAreaOptions = {
    now: opts.now,
    billingDetails: opts.billingDetails ?? false,
    contract: opts.contract ?? false,
    ...(opts.customerAccess === undefined
      ? {}
      : {
          customerAccess: createCustomerAccess({
            ...opts.customerAccess,
            sessions,
            now: opts.now,
            totpKey: opts.totpKey,
            report: opts.report,
            ...(opts.onSessionEnded === undefined ? {} : { onSessionEnded: opts.onSessionEnded }),
          }),
        }),
  };
  app.register(async (guarded) => {
    guarded.addHook(
      'onRequest',
      requireOperatorSession({
        sessions,
        now: opts.now,
        ...(opts.checkSession === undefined ? {} : { checkSession: opts.checkSession }),
        ...(opts.onSessionEnded === undefined ? {} : { onSessionEnded: opts.onSessionEnded }),
      }),
    );

    guarded.get('/session', async (_request, reply) => {
      const state: OperatorSessionState = { signed_in: true };
      return reply.code(200).send(checkReply(OperatorSessionStateSchema, state));
    });

    for (const area of areas) await guarded.register(area, areaOptions);
  });
};
