import { describe, expect, it } from 'vitest';
import { STAFF_ACCESS_MARK_COOKIE_NAME } from '@fluvo/schemas';
import { clearStaffAccessMark, hasStaffAccessMark } from './access-mark';

// Merker des Betreiber-Zugriffs (ADR 0075): Der Server setzt beim Einlösen ein Cookie ohne Geheimnis, damit die App
// schon vor der ersten Anfrage weiß, dass sie auf diesem Rechner nichts ablegen darf. Gelesen wird die Zeichenkette
// aus `document.cookie`, hereingereicht; nur genau dieser Name mit genau dem Wert `1` zählt.

describe('hasStaffAccessMark', () => {
  it('erkennt den Merker allein und zwischen anderen Cookies', () => {
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark=1')).toBe(true);
    expect(hasStaffAccessMark('theme=dark; __Host-flovu_staff_access_mark=1; x=y')).toBe(true);
    expect(hasStaffAccessMark('a=b;__Host-flovu_staff_access_mark=1')).toBe(true);
  });

  it('nimmt ohne Cookies und ohne den Merker nichts an', () => {
    expect(hasStaffAccessMark('')).toBe(false);
    expect(hasStaffAccessMark('theme=dark; x=y')).toBe(false);
  });

  it('zählt nur genau den Wert 1', () => {
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark=')).toBe(false);
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark=0')).toBe(false);
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark=11')).toBe(false);
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark')).toBe(false);
  });

  it('verwechselt ähnliche Namen nicht mit dem Merker', () => {
    expect(hasStaffAccessMark('x__Host-flovu_staff_access_mark=1')).toBe(false);
    expect(hasStaffAccessMark('__Host-flovu_staff_access_mark_old=1')).toBe(false);
    expect(hasStaffAccessMark('flovu_staff_access_mark=1')).toBe(false);
    expect(hasStaffAccessMark('other=__Host-flovu_staff_access_mark=1')).toBe(false);
  });
});

describe('hasStaffAccessMark und der Server', () => {
  it('liest den Namen, den der Server setzt', () => {
    expect(hasStaffAccessMark(`${STAFF_ACCESS_MARK_COOKIE_NAME}=1`)).toBe(true);
  });
});

// Erreicht das Aufräumen den Server nicht, löscht die App den Merker selbst. Das Cookie trägt `__Host-`: Gelöscht wird
// es nur mit denselben Merkmalen, unter denen der Server es setzt (Secure, Path=/, ohne Domain).
describe('clearStaffAccessMark', () => {
  it('schreibt genau einmal das abgelaufene Cookie mit den Merkmalen des Servers', () => {
    const written: string[] = [];

    clearStaffAccessMark((cookie) => written.push(cookie));

    expect(written).toEqual([
      `${STAFF_ACCESS_MARK_COOKIE_NAME}=; Max-Age=0; Path=/; Secure; SameSite=Strict`,
    ]);
  });
});
