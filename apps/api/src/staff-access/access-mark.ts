import { STAFF_ACCESS_MARK_COOKIE_NAME } from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest } from 'fastify';

// Merker neben dem Cookie der Zugriffs-Sitzung des Betreibers: Die Restaurant-App liest ihn per `document.cookie` und
// legt im Zugriff nichts auf dem Rechner ab (keinen Ausfall-Stand, keine Einstellungen), noch bevor sie den Server
// fragt. Das Zugriffs-Cookie selbst ist HttpOnly und fuer die Seite unsichtbar.
//
// Kein Geheimnis: Der Wert ist immer `1` und oeffnet nichts. Ein untergeschobener Merker laesst die App hoechstens
// vorsichtiger sein; was der Server erlaubt, entscheidet allein die Sitzung. Gleiche Lebensdauer wie das
// Zugriffs-Cookie (reines Sitzungs-Cookie ohne `Max-Age` und `Expires`) und dieselben Bedingungen des Praefix __Host-.
// Den Namen teilt der Server mit der App (`@fluvo/schemas`).

export const STAFF_ACCESS_MARK_VALUE = '1';

// Ohne `httpOnly`, damit die Seite ihn lesen kann. Eine Definition fuer Setzen und Loeschen, damit der Browser beim
// Loeschen dasselbe Cookie trifft.
export const STAFF_ACCESS_MARK_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: false,
  secure: true,
  sameSite: 'strict',
} as const;

export function setStaffAccessMark(reply: FastifyReply): void {
  reply.setCookie(
    STAFF_ACCESS_MARK_COOKIE_NAME,
    STAFF_ACCESS_MARK_VALUE,
    STAFF_ACCESS_MARK_COOKIE_OPTIONS,
  );
}

// Ende des Zugriffs: Der Merker geht immer mit, auch wenn der Browser ihn nicht mitschickte.
export function clearStaffAccessMarkAlways(reply: FastifyReply): void {
  reply.clearCookie(STAFF_ACCESS_MARK_COOKIE_NAME, STAFF_ACCESS_MARK_COOKIE_OPTIONS);
}

// Wer das Zugriffs-Cookie beim Beginn oder Ende einer Personen-Sitzung im Browser wegraeumt, raeumt den Merker mit weg;
// sonst hielte sich die App einer Person fuer einen Zugriff des Betreibers. Nur, wenn er mitkam.
export function clearStaffAccessMark(request: FastifyRequest, reply: FastifyReply): void {
  if (request.cookies[STAFF_ACCESS_MARK_COOKIE_NAME] === undefined) return;
  clearStaffAccessMarkAlways(reply);
}
