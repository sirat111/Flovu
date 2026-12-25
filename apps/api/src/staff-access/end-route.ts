import type { FastifyPluginAsync } from 'fastify';
import {
  COOKIE_NAME,
  STAFF_ACCESS_COOKIE_NAME,
  STAFF_ACCESS_COOKIE_OPTIONS,
} from '../plugins/auth.js';
import { ipThrottlePreHandler, type IpThrottle } from '../throttle.js';
import { clearStaffAccessMark, clearStaffAccessMarkAlways } from './access-mark.js';
import { namedStaffAccess, refuseOtherStaffAccess } from './access-name.js';
import { createLeaveStaffAccess, type LeaveStaffAccessOptions } from './leave-access.js';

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
// Nennt die Anfrage einen anderen Zugriff als den laufenden, kommt sie aus einem Fenster, das noch ein anderes
// Restaurant zeigt (Nachtrag 2026-12-25): Der laufende Zugriff geht weiter, und seine Cookies bleiben.
//
// Ohne Sitzungs-Hook ist der Weg oeffentlich; die Drossel je Quell-Adresse steht deshalb vor allem anderen, noch vor
// dem Lesen des Bodys. Eine gebremste Anfrage beendet nichts, schreibt nichts ins Protokoll und aendert kein Cookie.

export const STAFF_ACCESS_END_PATH = '/end';

export interface StaffAccessEndOptions extends LeaveStaffAccessOptions {
  readonly throttle: IpThrottle;
}

export const staffAccessEndRoute: FastifyPluginAsync<StaffAccessEndOptions> = async (app, opts) => {
  const leave = createLeaveStaffAccess(opts);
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
    const left =
      session === undefined ? 'not_active' : await leave(session, namedStaffAccess(request));
    if (left === 'other_access') return refuseOtherStaffAccess(reply);
    reply.clearCookie(STAFF_ACCESS_COOKIE_NAME, STAFF_ACCESS_COOKIE_OPTIONS);
    clearStaffAccessMarkAlways(reply);
    if (left === 'not_active') return reply.code(401).send({ error: 'unauthorized' });
    return reply.code(204).send();
  });
};
