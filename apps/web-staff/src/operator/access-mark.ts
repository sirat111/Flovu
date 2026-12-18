import { STAFF_ACCESS_MARK_COOKIE_NAME } from '@fluvo/schemas';

// Merker des Betreiber-Zugriffs (ADR 0075). Der Server setzt ihn beim Einlösen des Tickets als Cookie ohne Geheimnis
// und nur für die Sitzung des Browsers; „Zugriff beenden“ und die Anmeldung einer Person löschen ihn. Er sagt der
// App schon vor der ersten Anfrage, dass sie auf diesem Rechner nichts ablegen und nichts Abgelegtes lesen darf.
// Gelesen wird die hereingereichte Zeichenkette aus `document.cookie`; es zählt nur genau dieser Name mit dem Wert 1.
// Er ist nicht HttpOnly: Erreicht das Aufräumen nach dem Ende den Server nicht, löscht die App ihn selbst.

const MARK_VALUE = '1';

export function hasStaffAccessMark(cookie: string): boolean {
  return cookie.split(';').some((pair) => {
    const at = pair.indexOf('=');
    if (at < 0) return false;
    return (
      pair.slice(0, at).trim() === STAFF_ACCESS_MARK_COOKIE_NAME &&
      pair.slice(at + 1).trim() === MARK_VALUE
    );
  });
}

// Ein `__Host-`-Cookie lässt sich nur mit denselben Merkmalen löschen, unter denen der Server es setzt: Secure, Path=/,
// ohne Domain. `write` schreibt wie `document.cookie = …`.
export function clearStaffAccessMark(write: (cookie: string) => void): void {
  write(`${STAFF_ACCESS_MARK_COOKIE_NAME}=; Max-Age=0; Path=/; Secure; SameSite=Strict`);
}
