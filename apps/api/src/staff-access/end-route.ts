import type { FastifyPluginAsync } from 'fastify';
import {
  COOKIE_NAME,
  STAFF_ACCESS_COOKIE_NAME,
  STAFF_ACCESS_COOKIE_OPTIONS,
} from '../plugins/auth.js';
import { ipThrottlePreHandler, type IpThrottle } from '../throttle.js';
import { clearStaffAccessMark, clearStaffAccessMarkAlways } from './access-mark.js';
import type { BeforeAccessCheck } from './before-access-check.js';
import type { StaffAccessEnding } from './end-of-access.js';
import type { StaffAccessStore } from './session-store.js';

// „Zugriff beenden“ in der Restaurant-App (ADR 0075 Punkt 2, Nachtrag 2026-12-14 Punkt 2). Der Weg beendet die
// Zugriffs-Sitzung im Speicher, schreibt ihr Ende ueber die hereingereichte Funktion ins Betreiber-Protokoll und raeumt
// Zugriffs-Cookie und Merker im Browser weg. Die Anfrage kommt von der Restaurant-App selbst; die allgemeine
// Herkunftspruefung gilt unveraendert.
//
// Bewusst ohne Sitzungs-Hook: Ist der Zugriff am Server schon abgelaufen, antwortete der Hook 401, bevor die Cookies
// weggeraeumt sind, und ein liegen gebliebener Merker hielte die App bis zum Beenden des Browsers auf „Zugriff
// beendet“. Der Weg loest deshalb keine Sitzung auf und gibt keine frei; er kann nur beenden. Jeder andere aendernde
// Weg bleibt hinter dem Hook, der den Betreiber abweist, solange die Route ihn nicht freischaltet. Das Ende steht genau
// einmal im Protokoll, weil der Speicher jede Sitzung nur einmal herausgibt, gleich ob dieser Weg, die Kontopruefung
// oder der Aufraeum-Takt sie nimmt. Vorher laeuft derselbe Schritt wie vor jeder Pruefung eines Zugriffs, damit ein
// Zugriff, dessen Betreiber-Sitzung still abgelaufen ist, mit diesem Grund endet und nicht als Klick.
//
// Der Weg kennt weder Betreiber-Code noch Datenbank. Eine Personen-Sitzung beendet hier nichts.
//
// Ohne Sitzungs-Hook ist der Weg oeffentlich; die Drossel je Quell-Adresse steht deshalb vor allem anderen, noch vor
// dem Lesen des Bodys. Eine gebremste Anfrage beendet nichts, schreibt nichts ins Protokoll und aendert kein Cookie.

export const STAFF_ACCESS_END_PATH = '/end';

export interface StaffAccessEndOptions {
  readonly store: StaffAccessStore;
  // Ein Klick heisst `left`; war die Sitzung schon abgelaufen, macht die Ende-Stelle `expired` daraus. Das gilt auch,
  // wenn die App nach einer 401 ueber diesen Weg aufraeumt.
  readonly ending: Pick<StaffAccessEnding, 'end'>;
  readonly throttle: IpThrottle;
  readonly now: () => Date;
  // Laeuft vor dem Herausnehmen der Sitzung mit der Uhr der Anfrage. Ist die Betreiber-Sitzung des Kontos still
  // abgelaufen, endet der Zugriff hier mit `operator_session_ended`, und der Weg findet keine Sitzung mehr; sonst stuende
  // ein Klick danach als `left` im Protokoll. Wirft nicht; die Einhaengestelle reicht ihn mit `guardBeforeAccessCheck`
  // herein.
  readonly beforeAccessCheck?: BeforeAccessCheck;
}

export const staffAccessEndRoute: FastifyPluginAsync<StaffAccessEndOptions> = async (app, opts) => {
  app.addHook(
    'onRequest',
    ipThrottlePreHandler(opts.throttle, opts.now, 'staff_access.end_ip_cap'),
  );
  app.post(STAFF_ACCESS_END_PATH, async (request, reply) => {
    const session = request.cookies[STAFF_ACCESS_COOKIE_NAME];
    // Nur das Cookie einer Person: nichts beenden, ihr Cookie bleibt; ein liegen gebliebener Merker geht mit.
    if (session === undefined && request.cookies[COOKIE_NAME] !== undefined) {
      clearStaffAccessMark(request, reply);
      return reply.code(403).send({ error: 'forbidden' });
    }
    const now = opts.now();
    if (session !== undefined) opts.beforeAccessCheck?.(now);
    const ended = session === undefined ? null : opts.store.endSession(session, now);
    if (ended !== null) await opts.ending.end(ended, 'left');
    reply.clearCookie(STAFF_ACCESS_COOKIE_NAME, STAFF_ACCESS_COOKIE_OPTIONS);
    clearStaffAccessMarkAlways(reply);
    if (ended === null) return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(204).send();
  });
};
