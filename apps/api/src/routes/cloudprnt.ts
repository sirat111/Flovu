import { resolvePrinterByCredentials, withTenant, type ResolvedPrinter, type Tx } from '@fluvo/db';
import {
  confirmPrintJob,
  fetchNextPrintJob,
  nextOpenPrintJob,
  PRINTING_MODULE_KEY,
  recordPrinterPoll,
  type PollStatus,
  type PrintProvider,
  type WithdrawnJob,
} from '@fluvo/module-printing';
import {
  CloudPrntConfirmQuerySchema,
  CloudPrntDeviceIdSchema,
  CloudPrntFetchQuerySchema,
  CloudPrntJobTokenQuerySchema,
  CloudPrntJobTokenSchema,
  UNMATCHED_ROUTE,
  type PrinterCondition,
} from '@fluvo/schemas';
import type {
  FastifyBaseLogger,
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import type { ApiDeps } from '../deps.js';
import type { ErrorReportPoint } from '../error-report/point.js';
import { parseBody } from '../http-result.js';
import { sqlstateOf } from '../sqlstate.js';
import {
  createIpThrottle,
  createKeyedThrottle,
  createRejectionCounter,
  createWindowGate,
  ipThrottleKey,
  throttlePreHandler,
  type IpThrottle,
  type IpThrottleConfig,
  type KeyedThrottleConfig,
  type WindowGate,
} from '../throttle.js';

// CloudPRNT (ADR 0056 Punkt 6, ADR 0058): Ein Drucker fragt ab (POST), holt seinen naechsten Auftrag (GET) und
// bestaetigt ihn (DELETE), alles auf demselben Pfad. Er hat keine Sitzung und weist sich bei JEDER Anfrage per HTTP
// Basic aus (Geraete-ID : Schluessel), nie in der URL. Der Schluessel gilt bis zum Widerruf; deshalb bremsen mehrere
// Stufen das Raten, und jede Ablehnung sieht gleich aus (kein Existenz-Orakel).
//
// Nur ueber TLS (ADR 0058): `server-env.ts` laesst den Server ohne TLS nur auf Loopback lauschen; hinter dem
// Tuersteher endet TLS dort, und Klartext auf `/api` lehnt der Tuersteher ab (ADR 0061).
//
// Aus Query und Body wird nichts geloggt oder zurueckgespiegelt; Logzeilen tragen nur Ereignis und IDs (Regel 8).

export interface CloudPrntRoutesOptions {
  readonly deps: ApiDeps;
  readonly provider: PrintProvider;
  // Je Quell-IP fuer Abfrage und Abholen, vor Hash und Datenbank.
  readonly ipThrottle: IpThrottleConfig;
  // Je Quell-IP fuer die Bestaetigung, eigenes Budget.
  readonly confirmIpThrottle: IpThrottleConfig;
  // Sperre je Paar aus Quelle und angegebener Geraete-ID auf abgelehnte Ausweise.
  readonly rejectedPairThrottle: IpThrottleConfig;
  // Deckel je Quelle ueber alle abgelehnten Ausweise.
  readonly rejectedThrottle: IpThrottleConfig;
  // Je ausgewiesenem Drucker und je Restaurant, fuer Abfrage und Abholen.
  readonly deviceThrottle: KeyedThrottleConfig;
  // Je ausgewiesenem Drucker und je Restaurant, fuer die Bestaetigung.
  readonly confirmDeviceThrottle: KeyedThrottleConfig;
}

// Ein Star-Drucker schickt bei der Abfrage wenige hundert Byte Status, beim Abholen und Bestaetigen keinen Body.
const BODY_LIMIT_BYTES = 4_096;

interface BasicCredentials {
  readonly deviceId: string;
  readonly token: string;
}

const BASIC = /^Basic ([A-Za-z0-9+/]+={0,2})$/i;

// Kaputt, leer oder ohne Doppelpunkt ist wie kein Ausweis.
function basicCredentials(header: string | undefined): BasicCredentials | undefined {
  const encoded = header === undefined ? undefined : BASIC.exec(header)?.[1];
  if (encoded === undefined) return undefined;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return undefined;
  return { deviceId: decoded.slice(0, colon), token: decoded.slice(colon + 1) };
}

// Die angegebene Geraete-ID, wenn sie eine UUID ist (nur dann kann sie ein Drucker sein), in Kleinbuchstaben: So hat
// eine ID nicht ueber zwei Schreibweisen zwei Budgets. Als validierte UUID darf sie in eine Logzeile.
function deviceKeyOf(credentials: BasicCredentials | undefined): string | undefined {
  if (credentials === undefined) return undefined;
  const id = CloudPrntDeviceIdSchema.safeParse(credentials.deviceId);
  return id.success ? id.data.toLowerCase() : undefined;
}

// Jede Ablehnung byte-gleich: ob Header fehlt, kaputt ist, ID oder Schluessel nicht passen oder der Drucker
// widerrufen ist.
async function unauthorized(reply: FastifyReply): Promise<FastifyReply> {
  await reply
    .code(401)
    .header('WWW-Authenticate', 'Basic realm="fluvo"')
    .send({ error: 'unauthorized' });
  return reply;
}

async function tooManyRequests(
  reply: FastifyReply,
  retryAfterSeconds: number,
): Promise<FastifyReply> {
  await reply
    .code(429)
    .header('Retry-After', String(retryAfterSeconds))
    .send({ error: 'too_many_requests' });
  return reply;
}

function printerIds(printer: ResolvedPrinter): Record<string, string> {
  return { device_id: printer.device_id, tenant_id: printer.tenant_id };
}

// Ein Ausweisversuch, wie ihn die Sperren sehen: die normalisierte Quelle und, wenn die ID eine UUID ist, das Paar.
interface Attempt {
  readonly source: string;
  readonly deviceKey: string | undefined;
  readonly pair: string | undefined;
}

// Ein vorgemerkter Versuch mit den Fenstern, in denen er zaehlt.
interface Reservation {
  readonly pair: string;
  readonly pairWindow: number;
  readonly sourceWindow: number;
}

function attemptOf(ip: string, deviceKey: string | undefined): Attempt {
  const source = ipThrottleKey(ip);
  return {
    source,
    deviceKey,
    pair: deviceKey === undefined ? undefined : `${source}|${deviceKey}`,
  };
}

// Sperren auf Ablehnungen, gefragt VOR dem Nachschlagen. Je Paar aus Quelle und Geraete-ID: Ein falsch eingestellter
// Drucker sperrt nur sich selbst, und wer von anderswo eine fremde ID beschiesst, sperrt nur sein eigenes Paar — eine
// Sperre je ID ueber alle Quellen gibt es bewusst nicht, sie waere der Hebel, einen Drucker lahmzulegen. Dazu ein
// Deckel je Quelle ueber alle Ablehnungen gegen Raten mit vielen IDs; was schon am Paar scheitert, zaehlt dort nicht.
function createRejectionLocks(opts: CloudPrntRoutesOptions) {
  const byPair = createRejectionCounter(opts.rejectedPairThrottle);
  const bySource = createRejectionCounter(opts.rejectedThrottle);
  // Je eine Zeile je Fenster insgesamt: viele erfundene IDs fluten das Log nicht.
  const pairWarning = createWindowGate(opts.rejectedPairThrottle.windowMs);
  const sourceWarning = createWindowGate(opts.rejectedThrottle.windowMs);
  return {
    // Sekunden bis zum Fensterende, wenn gesperrt; sonst `undefined`.
    lockedFor(attempt: Attempt, now: Date, log: FastifyBaseLogger): number | undefined {
      const pair = attempt.pair === undefined ? undefined : byPair.blockedFor(attempt.pair, now);
      if (pair !== undefined) {
        if (pairWarning.firstInWindow(now)) {
          log.warn(
            { event: 'cloudprnt.rejected_pair_locked', device_id: attempt.deviceKey },
            'cloudprnt: device id locked at this source',
          );
        }
        return pair;
      }
      const source = bySource.blockedFor(attempt.source, now);
      // Ohne Adresse (Regel 8).
      if (source !== undefined && sourceWarning.firstInWindow(now)) {
        log.warn({ event: 'cloudprnt.rejected_source_locked' }, 'cloudprnt: source locked');
      }
      return source;
    },
    // Vor dem Nachschlagen vormerken: gleichzeitige Versuche ueberholen die Sperre so nicht.
    reserve(attempt: Attempt, pair: string, now: Date): Reservation {
      return {
        pair,
        pairWindow: byPair.record(pair, now),
        sourceWindow: bySource.record(attempt.source, now),
      };
    },
    // Ein gueltiger Ausweis verbraucht im Ergebnis nichts.
    release(attempt: Attempt, reservation: Reservation, now: Date): void {
      byPair.release(reservation.pair, reservation.pairWindow, now);
      bySource.release(attempt.source, reservation.sourceWindow, now);
    },
  };
}

interface Context {
  readonly deps: ApiDeps;
  readonly provider: PrintProvider;
  readonly report: ErrorReportPoint;
  // Je eine Zeile je Fenster insgesamt: Ein Drucker fragt alle paar Sekunden ab und flutete sonst das Log.
  readonly mediaTypeWarning: WindowGate;
  readonly pollStatusWarning: WindowGate;
  readonly pollRecordWarning: WindowGate;
  readonly jobTokenWarning: WindowGate;
  printerOf(request: FastifyRequest): ResolvedPrinter;
}

const UNREADABLE: PollStatus = { kind: 'unreadable' };

// Der Body der Abfrage kommt als Text (eigener Parser der Route) und wird erst hier, nach dem Ausweis, als JSON
// gelesen; den Zustand darin liest der Adapter. Ohne Body ist nichts gemeldet, kaputtes JSON ist unlesbar.
function pollStatusOf(provider: PrintProvider, body: unknown): PollStatus {
  if (typeof body !== 'string' || body === '') return provider.readPollStatus(undefined);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // Die Meldung von `JSON.parse` zitiert den Body; sie wird verworfen, der Drucker bekommt die normale Antwort.
    return UNREADABLE;
  }
  return provider.readPollStatus(parsed);
}

// Lebenszeichen und Zustand in einem Savepoint: Scheitert das Schreiben, bleibt die Tenant-Transaktion nutzbar und die
// Abfrage antwortet trotzdem — ein fehlendes Lebenszeichen ist besser als ein Drucker, der nicht mehr abholt. Geloggt
// und gemeldet werden nur Kennungen und der SQLSTATE, nie Body oder Fehlermeldung.
async function recordPollSafely(
  ctx: Context,
  request: FastifyRequest,
  tx: Tx,
  printer: ResolvedPrinter,
  condition: PrinterCondition | null,
  now: Date,
): Promise<void> {
  try {
    await tx.transaction((sp) => recordPrinterPoll(sp, printer, condition, now));
  } catch (error) {
    const sqlstate = sqlstateOf(error);
    if (ctx.pollRecordWarning.firstInWindow(now)) {
      request.log.error(
        {
          event: 'cloudprnt.poll_record_failed',
          ...printerIds(printer),
          ...(sqlstate === undefined ? {} : { sqlstate }),
        },
        'cloudprnt: printer poll could not be recorded',
      );
    }
    // Der Meldeweg buendelt Wiederholungen selbst; jede geht an ihn.
    ctx.report.server('server.unexpected', error, {
      route: request.routeOptions.url ?? UNMATCHED_ROUTE,
      tenantId: printer.tenant_id,
      module: PRINTING_MODULE_KEY,
      ...(sqlstate === undefined ? {} : { errorCode: sqlstate }),
    });
  }
}

// Abfrage. Aus dem Body (Status des Druckers) liest nur der Adapter den Zustand; ein unlesbarer Body heisst „Zustand
// unbekannt“ und schickt den Drucker nie in eine 400-Schleife. Er faellt aber auf: eine Warnzeile je Fenster, nur mit
// Kennungen — haengt der Zustand nur an ihm, sieht die Annahme sonst nie eine Stoerung. Lebenszeichen und Zustand werden
// in derselben Tenant-Transaktion gemerkt, in der nach wartenden Auftraegen gefragt wird. Der Body wird nie geloggt,
// auch nicht der Statuscode oder der gelesene Zustand: nur die Zustandsart landet in der Datenbank. `jobToken` ist die ID
// des angebotenen Auftrags: Der Drucker gibt sie beim Abholen und Bestaetigen zurueck (`jobTokenOf`). Sie steht dann in
// der URL und ist deshalb kein Geheimnis, sondern nur eine Kennung; ausweisen muss er sich weiter bei jeder Anfrage.
async function poll(ctx: Context, request: FastifyRequest, reply: FastifyReply) {
  const printer = ctx.printerOf(request);
  const status = pollStatusOf(ctx.provider, request.body);
  const condition = status.kind === 'condition' ? status.condition : null;
  const now = ctx.deps.now();
  if (status.kind === 'unreadable' && ctx.pollStatusWarning.firstInWindow(now)) {
    request.log.warn(
      { event: 'cloudprnt.poll_status_unreadable', ...printerIds(printer) },
      'cloudprnt: printer status could not be read',
    );
  }
  const jobId = await withTenant(printer.tenant_id, async (tx) => {
    await recordPollSafely(ctx, request, tx, printer, condition, now);
    return nextOpenPrintJob(tx, printer);
  });
  const mediaTypes = [ctx.provider.mediaType];
  return reply
    .code(200)
    .send(
      jobId === null
        ? { jobReady: false, mediaTypes }
        : { jobReady: true, mediaTypes, jobToken: jobId },
    );
}

// Die Kennung des Auftrags, um den es dem Drucker geht; `undefined`: Er nennt keine. Dann gilt, was ohne Kennung galt.
// Ein Wert, der keine ist, zaehlt ebenso, damit ein eigenwilliges Geraet weiter druckt — er faellt aber auf: eine
// Warnzeile je Fenster, ohne den Wert.
function jobTokenOf(
  ctx: Context,
  request: FastifyRequest,
  printer: ResolvedPrinter,
  now: Date,
): string | undefined {
  const query = CloudPrntJobTokenQuerySchema.safeParse(request.query);
  const value = query.success ? query.data.token : undefined;
  if (value === undefined) return undefined;
  const token = CloudPrntJobTokenSchema.safeParse(value);
  if (token.success) return token.data;
  if (ctx.jobTokenWarning.firstInWindow(now)) {
    request.log.warn(
      { event: 'cloudprnt.job_token_unreadable', ...printerIds(printer) },
      'cloudprnt: printer returned an unreadable job token',
    );
  }
  return undefined;
}

// Zurückgezogen: storniert, beendet oder nach einem Artwechsel nicht mehr passend. Nichts ist kaputt, deshalb keine
// Meldung.
function logWithdrawn(request: FastifyRequest, printer: ResolvedPrinter, job: WithdrawnJob): void {
  request.log.info(
    {
      event: 'cloudprnt.job_withdrawn',
      job_id: job.jobId,
      order_id: job.orderId,
      ...printerIds(printer),
    },
    'cloudprnt: print job no longer wanted, withdrawn',
  );
}

// Abholen: Der Bon entsteht jetzt aus dem heutigen Stand; gedruckt zaehlt erst die Bestaetigung.
async function fetchJob(ctx: Context, request: FastifyRequest, reply: FastifyReply) {
  const query = await parseBody(CloudPrntFetchQuerySchema, request.query, reply);
  if (query === undefined) return reply;
  const printer = ctx.printerOf(request);
  // Vor dem Abholen: ein fremder Medientyp laesst den Auftrag unveraendert.
  if (query.type !== undefined && query.type !== ctx.provider.mediaType) {
    if (ctx.mediaTypeWarning.firstInWindow(ctx.deps.now())) {
      request.log.warn(
        { event: 'cloudprnt.media_type_rejected', ...printerIds(printer) },
        'cloudprnt: printer asked for another media type',
      );
    }
    return reply.code(415).send({ error: 'unsupported_media_type' });
  }
  const now = ctx.deps.now();
  const token = jobTokenOf(ctx, request, printer, now);
  const result = await withTenant(printer.tenant_id, (tx) =>
    fetchNextPrintJob(tx, printer, ctx.provider, now, token),
  );
  for (const withdrawn of result.withdrawn) logWithdrawn(request, printer, withdrawn);
  if (result.kind === 'job') {
    if (result.refetched) {
      request.log.warn(
        { event: 'cloudprnt.job_refetched', job_id: result.jobId, ...printerIds(printer) },
        'cloudprnt: unconfirmed print job handed out again',
      );
    }
    return reply
      .code(200)
      .header('Content-Type', ctx.provider.mediaType)
      .send(Buffer.from(result.bytes));
  }
  if (result.kind === 'unprintable') {
    request.log.error(
      {
        event: 'cloudprnt.job_unprintable',
        reason: result.reason,
        job_id: result.jobId,
        ...printerIds(printer),
        ...(result.error === undefined ? {} : { err: result.error }),
      },
      'cloudprnt: print job cannot be printed, marked failed',
    );
    // Endgueltig: Der Bon kommt nie, deshalb auch an den Meldeweg (ADR 0060). Nur Kennungen und der feste Grund; der
    // Fehler bleibt draussen, seine Meldung kann Bon-Inhalt tragen. Die Geraete-ID wie bei jeder Servermeldung nicht.
    ctx.report.server('server.print_job_unprintable', null, {
      route: request.routeOptions.url ?? UNMATCHED_ROUTE,
      tenantId: printer.tenant_id,
      orderId: result.orderId,
      module: PRINTING_MODULE_KEY,
      errorType: result.reason,
    });
  }
  return reply.code(404).send({ error: 'not_found' });
}

// Bestaetigen: immer 200, damit der Drucker nicht wiederholt; den Ausgang liest der Adapter.
async function confirm(ctx: Context, request: FastifyRequest, reply: FastifyReply) {
  const query = CloudPrntConfirmQuerySchema.safeParse(request.query);
  // Eine unlesbare Query ist wie ein fehlender Code: nicht gedruckt.
  const confirmation = ctx.provider.readConfirmation(query.success ? query.data.code : undefined);
  const printer = ctx.printerOf(request);
  const now = ctx.deps.now();
  const token = jobTokenOf(ctx, request, printer, now);
  const result = await withTenant(printer.tenant_id, (tx) =>
    confirmPrintJob(tx, printer, confirmation, now, token),
  );
  const ids = printerIds(printer);
  if (result.kind === 'none') {
    // Moeglicher Doppeldruck, eine Bestaetigung ohne Abholen oder eine verspaetete fuer einen schon erledigten Auftrag.
    request.log.warn(
      {
        event: 'cloudprnt.confirm_without_job',
        ...(token === undefined ? {} : { job_id: token }),
        ...ids,
      },
      'cloudprnt: confirmation without fetched job',
    );
  } else if (result.kind === 'withdrawn') {
    logWithdrawn(request, printer, result);
  } else if (result.confirmation === 'failed') {
    request.log.error(
      { event: 'cloudprnt.job_failed', job_id: result.jobId, ...ids },
      'cloudprnt: printer reported a failed print job',
    );
    // Endgueltig: Der Bon kommt nicht von selbst, deshalb an den Meldeweg (ADR 0060). Nur Kennungen und ein fester
    // Grund, nie der Code oder Text des Druckers; die Geraete-ID wie bei jeder Servermeldung nicht.
    ctx.report.server('server.print_job_failed', null, {
      route: request.routeOptions.url ?? UNMATCHED_ROUTE,
      tenantId: printer.tenant_id,
      orderId: result.orderId,
      module: PRINTING_MODULE_KEY,
      errorType: 'printer_reported_failure',
    });
  } else if (result.confirmation === 'retry') {
    request.log.warn(
      { event: 'cloudprnt.job_retry', job_id: result.jobId, ...ids },
      'cloudprnt: printer not ready, print job queued again',
    );
  }
  return reply.code(200).send();
}

export const cloudPrntRoutes: FastifyPluginAsync<CloudPrntRoutesOptions> = async (app, opts) => {
  const { deps } = opts;
  // Abfrage und Abholen teilen ein Budget je Quelle; die Bestaetigung hat ein eigenes. Ein echter Drucker bestaetigt
  // nie oefter, als er abholt — ein verbrauchtes Abfrage-Budget weist so nie eine Bestaetigung ab (sonst
  // Doppeldruck), und falsche Ausweise per DELETE bleiben trotzdem je Quelle begrenzt.
  const pollByIp = createIpThrottle(opts.ipThrottle);
  const confirmByIp = createIpThrottle(opts.confirmIpThrottle);
  const locks = createRejectionLocks(opts);
  // Der ausgewiesene Drucker je Anfrage; nur diese Route liest ihn.
  const printers = new WeakMap<FastifyRequest, ResolvedPrinter>();

  const ctx: Context = {
    deps,
    provider: opts.provider,
    report: app.errorReport,
    mediaTypeWarning: createWindowGate(opts.deviceThrottle.windowMs),
    pollStatusWarning: createWindowGate(opts.deviceThrottle.windowMs),
    pollRecordWarning: createWindowGate(opts.deviceThrottle.windowMs),
    jobTokenWarning: createWindowGate(opts.deviceThrottle.windowMs),
    printerOf(request) {
      const printer = printers.get(request);
      // Der Ausweis laeuft als preHandler vor jedem Handler; fehlt der Drucker, ist das ein Programmierfehler.
      if (printer === undefined) throw new Error('cloudprnt: request without printer');
      return printer;
    },
  };

  function ipStageOf(request: FastifyRequest): IpThrottle {
    return request.method === 'DELETE' ? confirmByIp : pollByIp;
  }

  // Reihenfolge fuer alle Methoden: Stufe je Quelle (vor Hash und Datenbank), Ausweis lesen, Sperre des Paars,
  // Deckel der Quelle, Versuch vormerken, nachschlagen. Ein gueltiger Ausweis gibt den Vormerk zurueck.
  const authenticate: preHandlerAsyncHookHandler = async (request, reply) => {
    const now = deps.now();
    const ip = ipStageOf(request).hit(request.ip, now);
    if (!ip.allowed) {
      if (ip.logCap) {
        request.log.warn(
          { event: 'throttle.cloudprnt_ip_cap' },
          'throttle: per-source limit reached',
        );
      }
      return tooManyRequests(reply, ip.retryAfterSeconds);
    }
    const credentials = basicCredentials(request.headers.authorization);
    const attempt = attemptOf(request.ip, deviceKeyOf(credentials));
    const lockedFor = locks.lockedFor(attempt, now, request.log);
    if (lockedFor !== undefined) return tooManyRequests(reply, lockedFor);
    // Ohne Ausweis oder mit einer ID, die keine UUID ist, wird nichts nachgeschlagen und nichts geraten: Das zaehlt
    // nicht als Ablehnung, sonst sperrte ein Drucker im Werkszustand die gueltigen Drucker seiner Adresse aus.
    if (credentials === undefined || attempt.pair === undefined) return unauthorized(reply);
    const reservation = locks.reserve(attempt, attempt.pair, now);
    let printer: ResolvedPrinter | null;
    try {
      printer = await resolvePrinterByCredentials(credentials.deviceId, credentials.token);
    } catch (error) {
      // Ein Fehler der Datenbank ist keine Ablehnung: Ein Ausfall darf gueltige Drucker nicht sperren.
      locks.release(attempt, reservation, deps.now());
      throw error;
    }
    if (printer === null) return unauthorized(reply);
    locks.release(attempt, reservation, deps.now());
    printers.set(request, printer);
    return undefined;
  };

  // Je Drucker und Restaurant; die Bestaetigung zaehlt in einer eigenen, groesseren Instanz.
  const keyOf = (request: FastifyRequest) => {
    const printer = printers.get(request);
    return printer === undefined
      ? undefined
      : { tenantId: printer.tenant_id, deviceId: printer.device_id };
  };
  const pollByPrinter = throttlePreHandler(
    createKeyedThrottle(opts.deviceThrottle),
    keyOf,
    deps.now,
    'throttle.cloudprnt',
  );
  const confirmByPrinter = throttlePreHandler(
    createKeyedThrottle(opts.confirmDeviceThrottle),
    keyOf,
    deps.now,
    'throttle.cloudprnt_confirm',
  );

  // Der Body der Abfrage bleibt bis nach dem Ausweis Text: Ein Unbekannter bringt so keinen JSON-Parser zum Laufen, und
  // kaputtes JSON eines echten Druckers endet nicht in einer 400 mit Fehlerzeile. Gilt nur in dieser Route (eigener
  // Kontext); zu grosse Bodies lehnt Fastify vor dem Parser ab (413), ohne den Body zu loggen.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string', bodyLimit: BODY_LIMIT_BYTES },
    (_request, body, done) => {
      done(null, body);
    },
  );

  const common = { bodyLimit: BODY_LIMIT_BYTES };
  app.post(
    '/cloudprnt',
    { ...common, preHandler: [authenticate, pollByPrinter] },
    async (request, reply) => poll(ctx, request, reply),
  );
  // Kein HEAD: Er holte einen Auftrag ab, ohne ihn auszuliefern.
  app.get(
    '/cloudprnt',
    { ...common, exposeHeadRoute: false, preHandler: [authenticate, pollByPrinter] },
    async (request, reply) => fetchJob(ctx, request, reply),
  );
  app.delete(
    '/cloudprnt',
    { ...common, preHandler: [authenticate, confirmByPrinter] },
    async (request, reply) => confirm(ctx, request, reply),
  );
};
