import { readLiveState } from '@fluvo/core';
import { resolveSession, withTenant, type Tx } from '@fluvo/db';
import { readUnacknowledgedPrintMark } from '@fluvo/module-printing';
import { LiveStateSchema, type LiveState } from '@fluvo/schemas';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ApiDeps } from '../deps.js';
import type { LineOutput, LineRefusal, LiveLines } from '../live-lines.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { COOKIE_NAME, deviceThrottleKey, requireStaff, staffAuthOf } from '../plugins/auth.js';
import { isForeignReader } from '../plugins/security-headers.js';
import { createWindowGate, throttlePreHandler, type KeyedThrottle } from '../throttle.js';

export interface LiveRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Drossel wie die Lesewege der Uebersicht: Die Abfrage alle paar Sekunden gehoert zu deren Budget je Geraet.
  readonly throttle: KeyedThrottle;
  readonly lines: LiveLines;
  // Dieselben erlaubten Herkuenfte wie die Herkunftspruefung der schreibenden Wege.
  readonly allowedOrigins: ReadonlySet<string>;
}

// Muster der Leitung, wie Fastify es kennt: Ihre Anfragen stehen nicht im Anfrage-Protokoll (`server-options.ts`).
export const LIVE_STREAM_ROUTE = '/api/live/stream';

const LIMIT_WARNING_WINDOW_MS = 60_000;
const LIMIT_WARNING_TENANTS = 1_000;

// Live-Meldung am Annahme-Tablet (ADR 0076): eine Momentaufnahme ohne Personendaten, an der die App erkennt, ob sie neu
// laden und ob sie klingeln muss, und eine offene Leitung, die nur „neu laden“ sagt. Nur fuer Personen des Restaurants:
// Beim Betreiber im Betrieb (ADR 0075) klingelt nichts.
export const liveRoutes: FastifyPluginAsync<LiveRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireStaff);

  const throttled = {
    preHandler: throttlePreHandler(
      opts.throttle,
      deviceThrottleKey,
      opts.deps.now,
      'throttle.order_read',
    ),
  };

  app.get('/live/state', throttled, async (request, reply) => {
    const auth = staffAuthOf(request);
    const now = opts.deps.now();
    const state = await withTenant(auth.tenantId, (tx) => readState(tx, auth.tenantId, now));
    const checked = LiveStateSchema.safeParse(state);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_live_response', auth.tenantId, checked.error);
      throw new Error('GET /live/state: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  const limitWarning = createWindowGate(LIMIT_WARNING_WINDOW_MS, LIMIT_WARNING_TENANTS);

  app.get(
    '/live/stream',
    {
      ...throttled,
      // Ein HEAD liefe durch denselben Handler und hielte einen Platz, ohne je zu lesen.
      exposeHeadRoute: false,
      // Andere GET-Wege schuetzt der Browser mit CORS. Eine Leitung von fremder Seite haelt aber schon durch das Oeffnen
      // einen Platz, auch wenn sie nichts lesen darf.
      onRequest: async (request, reply) => {
        if (!isForeignReader(request, opts.allowedOrigins)) return;
        await reply.code(403).send({ error: 'forbidden_origin' });
        return reply;
      },
    },
    async (request, reply) => {
      const auth = staffAuthOf(request);
      // Fastify sendet den Strom selbst: So laufen die Hooks der Sicherheits-Header wie bei jeder Antwort.
      const stream = new Readable({ read: () => undefined });
      const opened = opts.lines.open({
        tenantId: auth.tenantId,
        deviceId: auth.deviceId,
        isSessionValid: sessionCheckOf(request, auth.tenantId, opts.deps.now),
        output: outputOf(stream, reply),
      });
      if (!opened.ok) {
        if (
          opened.reason !== 'unavailable' &&
          limitWarning.firstInWindow(opts.deps.now(), auth.tenantId)
        ) {
          request.log.warn(
            { event: 'live.line_refused', reason: opened.reason, tenant_id: auth.tenantId },
            'live line refused, limit reached',
          );
        }
        return refuse(reply, opened.reason);
      }
      // Fastify zerstoert den Strom, sobald der Empfaenger weg ist, auch wenn er es schon vorher war.
      stream.once('close', opened.close);
      return (
        reply
          .code(200)
          .header('Content-Type', 'text/event-stream; charset=utf-8')
          // Gegen Zwischenspeicher eines Proxys davor, der erst volle Bloecke weiterreicht.
          .header('X-Accel-Buffering', 'no')
          // Nach dem Ende bleibt keine ruhende Verbindung uebrig, auf die der Server beim Beenden warten muesste.
          .header('Connection', 'close')
          .send(stream)
      );
    },
  );
};

// Der Kern kennt Bestellungen und Zettel, das Druck-Modul die Bestaetigung des Druckers. Beides geht in eine Kennung: Die
// Uebersicht laedt auch dann neu, wenn aus einem Notdruck „unquittiert gedruckt“ wird.
async function readState(tx: Tx, tenantId: string, now: Date): Promise<LiveState> {
  const state = await readLiveState(tx, now);
  const printed = await readUnacknowledgedPrintMark(tx, { tenantId });
  if (printed === null) return state;
  const revision = createHash('sha256').update(`${state.orders_revision}:${printed}`);
  return { ...state, orders_revision: revision.digest('hex') };
}

// Dieselbe Pruefung wie am Eingang (Abmelden, neue PIN, gesperrtes Geraet, Ablauf), dazu dasselbe Restaurant. Das Token
// bleibt im Speicher der Leitung.
function sessionCheckOf(
  request: FastifyRequest,
  tenantId: string,
  now: () => Date,
): () => Promise<boolean> {
  const token = request.cookies[COOKIE_NAME];
  return async () => {
    if (token === undefined) return false;
    const session = await resolveSession(token, now());
    return session !== null && session.tenant_id === tenantId;
  };
}

function outputOf(stream: Readable, reply: FastifyReply): LineOutput {
  return {
    write: (message) => void stream.push(message),
    pendingBytes: () => stream.readableLength + reply.raw.writableLength,
    end: () => {
      if (!stream.destroyed) stream.push(null);
    },
    destroy: () => void stream.destroy(),
  };
}

function refuse(reply: FastifyReply, reason: LineRefusal): FastifyReply {
  return reason === 'unavailable'
    ? reply.code(503).header('Retry-After', '5').send({ error: 'unavailable' })
    : reply.code(429).header('Retry-After', '30').send({ error: 'too_many_requests' });
}
