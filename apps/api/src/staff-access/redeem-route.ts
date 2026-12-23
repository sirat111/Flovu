import { STAFF_ACCESS_PAGE_PATHS, StaffAccessRedeemFormSchema } from '@fluvo/schemas';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  STAFF_ACCESS_COOKIE_NAME,
  STAFF_ACCESS_COOKIE_OPTIONS,
} from '../plugins/auth.js';
import { isDocumentNavigation } from '../plugins/security-headers.js';
import { createWindowGate, type IpThrottle } from '../throttle.js';
import {
  StaffAccessStartLeftOpen,
  StaffAccessStartNotRecorded,
  type StaffAccessAuditWrite,
} from './access-audit.js';
import { setStaffAccessMark } from './access-mark.js';
import type { BeforeAccessCheck } from './before-access-check.js';
import type { StaffAccessEnd, StaffAccessEnding } from './end-of-access.js';
import type { PendingStaffAccess, StaffAccessCommit, StaffAccessStore } from './session-store.js';

// Einloese-Weg der Uebergabe vom Betreiber- zum Restaurant-Namen (ADR 0075 Punkt 1, Nachtrag 2026-12-14 Punkt 1): Die
// Betreiber-App schickt das Einmal-Ticket als Formular, das der Browser selbst absendet; nur so wird die Antwort 303
// eine echte Navigation in die Restaurant-App. Der Weg tauscht das Ticket gegen das Cookie der Zugriffs-Sitzung. Er
// kennt weder Betreiber-Code noch Datenbank; ob das Konto noch gilt, prueft der Sitzungs-Hook je Anfrage. Beginn des
// Zugriffs und Ende einer verdraengten Sitzung schreibt er ueber hereingereichte Funktionen ins Betreiber-Protokoll.
//
// Ticket und Sitzungswert stehen in keiner Logzeile und in keiner Antwort ausser im `Set-Cookie`. Jeder Fehlschlag
// sieht gleich aus: kein Hinweis, ob es das Ticket gab, ob es abgelaufen oder eingeloest war oder die Form nicht
// stimmte.
//
// Weil der Browser das Formular selbst abschickt, saehe der Mensch bei einem Fehlschlag die nackte Antwort. Ist die
// Anfrage eine Navigation, leitet der Weg deshalb auf eine Seite der Restaurant-App: eine fuer jede Abweisung (Ticket,
// Form, Herkunft, ein Zugriff, der schon waehrend seines Beginns endete), eine fuer die Drossel, eine fuer eine
// Stoerung. Jede andere Anfrage bekommt die Antwort wie bisher.

export const STAFF_ACCESS_PREFIX = '/staff-access';
export const STAFF_ACCESS_REDEEM_PATH = '/redeem';

const FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded';
// Ein Ticket hat 43 Zeichen; mehr als das Feld mit seinem Namen kommt von der Betreiber-App nie.
const FORM_BODY_LIMIT_BYTES = 256;

const FAILED = { error: 'unauthorized' } as const;
// Warnzeilen hoechstens einmal je Minute, wie die Herkunfts-Warnung des Betreiber-Bereichs.
const WARNING_WINDOW_MS = 60_000;

// Eine abgewiesene Herkunft faellt im Protokoll auf (falsch eingestellter Name oder Port, oder ein Versuch von fremder
// Seite), ohne Herkunft, Rechnername oder Adresse. Eine Funktion fuer beide Stellen, die abweisen (die allgemeine
// Herkunftspruefung und dieser Weg), damit sie sich ein Fenster teilen.
export type ForbiddenOriginWarning = (request: FastifyRequest) => void;

export function createForbiddenOriginWarning(now: () => Date): ForbiddenOriginWarning {
  const gate = createWindowGate(WARNING_WINDOW_MS);
  return (request) => {
    if (!gate.firstInWindow(now())) return;
    request.log.warn(
      { event: 'staff_access.forbidden_origin' },
      'staff access: redeem request from a foreign origin refused',
    );
  };
}

export interface StaffAccessRedeemOptions {
  readonly store: StaffAccessStore;
  // Herkunft des Betreiber-Bereichs als ganzer Wert (Schema, Name, Port), von der Einhaengestelle gebildet.
  readonly operatorOrigin: string;
  readonly throttle: IpThrottle;
  readonly now: () => Date;
  readonly warnForbiddenOrigin: ForbiddenOriginWarning;
  // Schreibt den Beginn ins Betreiber-Protokoll; wirft sie, entsteht kein Zugriff.
  readonly audit: StaffAccessAuditWrite;
  // Die eine Stelle fuer jedes Ende: fuer die verdraengte Sitzung und fuer eine, die waehrend ihres Beginns endete. Sie
  // zaehlt die laufende Einloesung als ausstehendes Ende und benennt einen Beginn, der ohne Ende stehen blieb.
  readonly ending: Pick<StaffAccessEnding, 'end' | 'whileStarting' | 'startLeftOpen'>;
  // Meldet einen Serverfehler, den dieser Weg einer Navigation als Seite beantwortet, an den Meldeweg der App; sonst
  // meldete ihn niemand, weil er den Fehlerweg der App nie erreicht.
  readonly reportFailure: (request: FastifyRequest, error: unknown) => void;
  // Meldet einen Zugriff, der wirklich begonnen hat (ADR 0075 Punkt 6): nach dem geschriebenen Beginn und nach dem
  // Anlegen der Sitzung, je Beginn einmal. Synchron; wirft er, beginnt der Zugriff trotzdem.
  readonly onStarted: (started: StaffAccessStarted) => void;
  // Laeuft vor dem Vormerken mit derselben Uhr (siehe `BeforeAccessCheck`): Ist die Betreiber-Sitzung des Kontos
  // inzwischen still abgelaufen, ist sein Ticket danach weg, und die Einloesung wird abgewiesen wie jedes unbrauchbare
  // Ticket, ohne dass ein Beginn entsteht. Noch einmal nach dem geschriebenen Beginn, direkt vor dem Anlegen: Lief die
  // Betreiber-Sitzung waehrend des Schreibens ab, ist die Vormerkung gestrichen, und es entsteht kein Zugriff. Wirft
  // nicht; die Einhaengestelle reicht ihn mit `guardBeforeAccessCheck` herein.
  readonly beforeAccessCheck?: BeforeAccessCheck;
}

// Was ein begonnener Zugriff seiner Meldung mitgibt: nur das Restaurant, nie Konto, Ticket oder Sitzungswert.
export interface StaffAccessStarted {
  readonly tenantId: string;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// Genau ein Feld `ticket` in der Form eines Tickets; alles andere ist kein Formular der Betreiber-App.
function ticketOf(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  const fields = [...new URLSearchParams(body)];
  if (fields.length !== 1) return null;
  const form = StaffAccessRedeemFormSchema.safeParse(Object.fromEntries(fields));
  return form.success ? form.data.ticket : null;
}

// Wirft das Anlegen nach geschriebenem Beginn (ein Fehler im Code), entsteht kein Zugriff, und der Fehler geht weiter.
// Kein Grund eines Endes passt: Eine Sitzung gab es nie, und das Restaurant hat den Beginn angenommen
// (`start_not_recorded` sagte das Gegenteil). Der Beginn bleibt deshalb ohne Ende stehen und wird als offen benannt.
function commitOrNameOpenStart(
  opts: Pick<StaffAccessRedeemOptions, 'store' | 'ending'>,
  redeemed: PendingStaffAccess,
): StaffAccessCommit {
  try {
    return opts.store.commit(redeemed);
  } catch (error) {
    // Erst benennen, dann streichen: Wirft das Streichen, ist der offene Beginn trotzdem benannt, und weiter geht der
    // Fehler des Anlegens, nicht der des Streichens.
    opts.ending.startLeftOpen(
      redeemed.access.tenantId,
      new StaffAccessStartLeftOpen(
        new AggregateError([error], 'staff access: session could not be opened after its start'),
      ),
    );
    try {
      opts.store.abandon(redeemed);
    } catch {
      // Der Fehler des Anlegens geht ohnehin an den Fehlerweg und der offene Beginn ist benannt; ein zweiter Fehler
      // desselben Speichers ersetzte nur den Anlass.
    }
    throw error;
  }
}

export const staffAccessRedeemRoute: FastifyPluginAsync<StaffAccessRedeemOptions> = async (
  app,
  opts,
) => {
  const toPage = (reply: FastifyReply, page: string): FastifyReply =>
    reply.code(303).header('Location', page).send();
  const failed = (request: FastifyRequest, reply: FastifyReply): FastifyReply =>
    isDocumentNavigation(request)
      ? toPage(reply, STAFF_ACCESS_PAGE_PATHS.rejected)
      : reply.code(401).send(FAILED);

  // Ein abgewiesenes Ticket faellt im Protokoll auf (Uhr falsch, Ticket zu spaet abgeschickt oder ein Rateversuch),
  // hoechstens einmal je Minute, ohne Ticket und ohne Adresse.
  const refusedWarning = createWindowGate(WARNING_WINDOW_MS);
  const refused = (request: FastifyRequest, reply: FastifyReply): FastifyReply => {
    if (refusedWarning.firstInWindow(opts.now())) {
      request.log.warn(
        { event: 'staff_access.redeem_refused' },
        'staff access: redeem with an unusable ticket refused',
      );
    }
    return failed(request, reply);
  };

  // Der Zugriff steht schon, Beleg ist das Betreiber-Protokoll: Eine gescheiterte Meldung haelt ihn nicht auf und steht
  // nur als feste Zeile im Log, ohne den Text des Fehlers.
  const announceStart = (request: FastifyRequest, started: StaffAccessStarted): void => {
    try {
      opts.onStarted(started);
    } catch (error) {
      request.log.error(
        {
          event: 'staff_access.start_notice_failed',
          error_class: error instanceof Error ? error.name : typeof error,
        },
        'staff access: start of an access could not be reported',
      );
    }
  };

  // Der Weg ist bewusst eine Anfrage von einem anderen Namen; die allgemeine Herkunftspruefung laesst genau die
  // Herkunft des Betreiber-Bereichs hierher durch, aber auch eine Anfrage ganz ohne `Origin`. Hier zaehlt nur genau
  // diese Herkunft, noch bevor ein Body gelesen oder das Ticket angesehen wird.
  app.addHook('onRequest', async (request, reply) => {
    if (firstHeader(request.headers.origin) !== opts.operatorOrigin) {
      opts.warnForbiddenOrigin(request);
      if (isDocumentNavigation(request)) return toPage(reply, STAFF_ACCESS_PAGE_PATHS.rejected);
      return reply.code(403).send({ error: 'forbidden_origin' });
    }
    return undefined;
  });

  // Drossel je Quell-Adresse, vor dem Lesen des Bodys und vor dem Einloesen: Eine gebremste Anfrage verbraucht kein
  // Ticket. Nach der Herkunftspruefung, damit eine fremde Seite im Browser des Betreibers sein Budget nicht aufbraucht.
  app.addHook('onRequest', async (request, reply) => {
    const decision = opts.throttle.hit(request.ip, opts.now());
    if (decision.allowed) return undefined;
    if (decision.logCap) {
      request.log.warn(
        { event: 'staff_access.redeem_ip_cap' },
        'throttle: per-source limit reached',
      );
    }
    reply.header('Retry-After', String(decision.retryAfterSeconds));
    if (isDocumentNavigation(request)) return toPage(reply, STAFF_ACCESS_PAGE_PATHS.throttled);
    return reply.code(429).send({ error: 'too_many_requests' });
  });

  // Nur hier gibt es einen Formular-Parser, und nur ihn: Der Text geht ungeparst an den Handler. Jeder andere Inhalt
  // (auch JSON) wird nicht gelesen und endet im Handler als Fehlschlag wie jeder andere, statt mit einer eigenen
  // Antwort des Rahmenwerks.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    FORM_CONTENT_TYPE,
    { parseAs: 'string', bodyLimit: FORM_BODY_LIMIT_BYTES },
    (_request, body, done) => {
      done(null, body);
    },
  );
  app.addContentTypeParser('*', (_request, _payload, done) => {
    done(null, undefined);
  });

  // Ein Body, den der Parser abweist (zu gross, abgebrochen), ist ein Fehlschlag wie jeder andere; im Protokoll steht
  // nur der Statuscode des Rahmenwerks. Alles Unerwartete geht an den Fehlerweg der App; einer Navigation antwortet
  // der Weg selbst mit der Seite fuer eine Stoerung, nach Logzeile und Meldung wie dort.
  const rejectedWarning = createWindowGate(WARNING_WINDOW_MS);
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const status: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'statusCode') : undefined;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      if (rejectedWarning.firstInWindow(opts.now())) {
        request.log.warn(
          { event: 'staff_access.redeem_rejected', status },
          'staff access: redeem request refused before the route',
        );
      }
      return failed(request, reply);
    }
    if (!isDocumentNavigation(request)) throw error;
    request.log.error(
      {
        event: 'staff_access.redeem_failed',
        error_class: error instanceof Error ? error.name : typeof error,
      },
      'staff access: redeem failed, browser sent to the failure page',
    );
    opts.reportFailure(request, error);
    return toPage(reply, STAFF_ACCESS_PAGE_PATHS.failed);
  });

  // Kein Zugriff ohne Protokoll: Die Sitzung ist nur vorgemerkt, bis der Beginn steht; so sieht und beendet sie vorher
  // kein anderer Weg, und kein Ende steht vor seinem Beginn. Laesst sich der Beginn nicht schreiben, verschwindet die
  // Vormerkung ohne Ende, bevor ihr Wert den Server verlaesst. Die Antwort ist ein Serverfehler, kein 401, damit die
  // Stoerung auffaellt; steht der Beginn dabei im Betreiber-Protokoll ohne Ende, benennt die Ende-Stelle diese Luecke.
  const writeStart = async (redeemed: PendingStaffAccess): Promise<void> => {
    try {
      await opts.audit({
        event: 'started',
        accountId: redeemed.access.accountId,
        tenantId: redeemed.access.tenantId,
      });
    } catch (error) {
      opts.store.abandon(redeemed);
      if (error instanceof StaffAccessStartLeftOpen) {
        opts.ending.startLeftOpen(redeemed.access.tenantId, error);
      }
      throw new StaffAccessStartNotRecorded(error);
    }
  };

  // Hat waehrend des Beginns das Ende der Betreiber-Sitzung, das Herunterfahren oder ein neueres Ticket die Vormerkung
  // gestrichen, schreibt dieser Weg ihr Ende jetzt, nach dem Beginn, und setzt kein Cookie. Das ist ein erwartbarer
  // Wettlauf, keine Stoerung: Antwort wie fuer ein unbrauchbares Ticket, eine Zeile auf Info-Stufe, keine Meldung.
  const open = async (
    request: FastifyRequest,
    reply: FastifyReply,
    redeemed: PendingStaffAccess,
    endHere: StaffAccessEnd,
  ): Promise<FastifyReply> => {
    // Erst das Ende der verdraengten Sitzung, dann der Beginn der neuen: So steht es auch im Protokoll.
    if (redeemed.ended !== null) await opts.ending.end(redeemed.ended, 'displaced');
    await writeStart(redeemed);
    // Was waehrend des Schreibens still ablief, wirkt hier, vor dem Anlegen; ohne Pause dazwischen.
    opts.beforeAccessCheck?.(opts.now());
    const committed = commitOrNameOpenStart(opts, redeemed);
    if (!committed.ok) {
      await endHere(redeemed.access, committed.reason);
      request.log.info(
        {
          event: 'staff_access.redeem_ended_during_start',
          reason: committed.reason,
          tenant_id: redeemed.access.tenantId,
        },
        'staff access: access ended while its start was being written, redeem refused',
      );
      return failed(request, reply);
    }
    announceStart(request, { tenantId: redeemed.access.tenantId });
    // Traegt der Browser schon eine Personen-Sitzung dieses Namens, wiese der Sitzungs-Hook beide Cookies zusammen
    // ab. Geloescht wird immer, nicht nur wenn es mitkam: Das Formular kommt vom Betreiber-Namen, und ist das eine
    // andere Site, schickt der Browser das `Strict`-Cookie nicht mit, obwohl es da ist. Geloescht wird nur das Cookie
    // im Browser; die Sitzung der Person bleibt bestehen.
    reply.clearCookie(COOKIE_NAME, SESSION_COOKIE_OPTIONS);
    reply.setCookie(STAFF_ACCESS_COOKIE_NAME, redeemed.session, STAFF_ACCESS_COOKIE_OPTIONS);
    setStaffAccessMark(reply);
    return reply.code(303).header('Location', '/').send();
  };

  app.post(STAFF_ACCESS_REDEEM_PATH, async (request, reply) => {
    // Die Form wird vor dem Einloesen geprueft: Ein Ticket in falscher Form bleibt unverbraucht.
    const ticket = ticketOf(request.body);
    if (ticket === null) return refused(request, reply);
    const now = opts.now();
    opts.beforeAccessCheck?.(now);
    const redeemed = opts.store.reserveTicket(ticket, now);
    if (redeemed === null) return refused(request, reply);
    // Vom Vormerken bis zum Ausgang zaehlt die Einloesung beim Herunterfahren als ausstehendes Ende.
    return opts.ending.whileStarting(redeemed.access.tenantId, (endHere) =>
      open(request, reply, redeemed, endHere),
    );
  });
};
