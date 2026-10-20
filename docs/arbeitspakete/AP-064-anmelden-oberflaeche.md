# AP-064 · Anmelden (Oberfläche) mit Navigationsleiste

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-20 · **Zuletzt geändert:** 2026-10-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-10-19 (Epic AP-060, je Scheibe nach Planfreigabe); Bau erst nach Freigabe des Plans
- **Phase:** fertig
- **Rang:** 2.5 — Notwendigkeit: erste echte Bedien-Seite am Tablet; ohne Anmeldung ist keine weitere Seite der Annahme vorführbar
- **Epic:** AP-060
- **In Arbeit seit:** 2026-10-20 · **Fertig am:** 2026-10-20

## Ziel

> Als Aushilfe an der Annahme will ich mich am Tablet mit einem Tipp auf meinen Namen und meiner PIN anmelden und wieder abmelden, damit die App weiß, wer arbeitet, und niemand sonst unter meinem Namen Bestellungen annimmt.

Die Annahme-App bekommt ihre erste echte Seite nach dem Prototyp `docs/konzept/oberflaechen/prototyp/annahme-anmelden/` und dem Design-System „Fokus“ (ADR 0032): „Wer arbeitet jetzt?“ mit den Personen vom Server, PIN-Eingabe, Fehler und Sperre, „Tablet nicht eingerichtet“, danach die Hülle mit Navigationsleiste und angemeldeter Person, Abmelden.

**Vorführung:** Am Tablet (oder Touch-Laptop) über HTTPS: Person antippen, falsche PIN, richtige PIN, nach dem Neuladen noch angemeldet, Abmelden; ein nicht eingerichtetes Gerät sieht den Hinweis statt der Personenliste; nach fünf Fehlversuchen die Sperre.

## Einordnung

- **Berührt:** [FEST] Regel 8 (keine Personendaten in URLs) · ADR 0025 (Sitzung, Gerät, PIN, Sperre) · ADR 0032 (Design-System „Fokus“) · ADR 0034 (Werkzeugkette `web-staff`, Importregel) · ADR 0035 (same-origin, CSP) · ADR 0036 (Anmeldung ohne Schicht) · Skills `fluvo-design-system`, `fluvo-accessibility`, `fluvo-offline-pwa`
- **Business Brain:** —
- **Lücken aus AP-060:** L04 (Sitzung über Neuladen und Browser-Schließen), L05 (Schutz zustandsändernder POSTs), L08 (Fehlerantworten anzeigen), L20–L22 (Anmelden, Abmelden, Sperre), L25 („Tablet nicht eingerichtet“), L28 (Navigationsleiste je Rolle), L29 (angemeldete Person im Kopf)
- **Nicht Teil dieses Pakets:** Bestellübersicht mit echten Daten (AP-065/066); Inhaber-Anmeldung per E-Mail-Link; Offline-Betrieb (ADR 0013); Geräteverwaltung durch den Inhaber in der App

## Abnahmekriterien

- [x] Die Anmeldeseite zeigt die aktiven Personen des Restaurants vom Server; Antippen, PIN, Anmelden; falsche PIN, Sperre und abgelaufene Sitzung mit verständlichem Hinweis ohne Restversuche und ohne Uhrzeit (L22).
- [x] Ein nicht eingerichtetes oder widerrufenes Gerät sieht den ganzseitigen Hinweis statt der Personenliste (L25).
- [x] Nach dem Neuladen bleibt die Person angemeldet; die Hülle zeigt die angemeldete Person und die Navigationsleiste je Rolle; Abmelden führt zurück zur Anmeldeseite.
- [x] Barrierefreiheit nach WCAG 2.2 AA (Tastatur, Fokus, Labels, Live-Hinweise, Tippziele 52/44/64 px) — axe ohne Verstöße im Ende-zu-Ende-Test.
- [x] Kein Token, keine PIN und kein Name in URLs, Logs oder im Speicher außer dort, wo der Plan es begründet.
- [x] `pnpm check` und `pnpm test:e2e` grün; Vorführung am Gerät.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; wie das Gerät sein Token hält, Sitzungsdauer, CSRF |
| 2 | `tdd-guide` | Tests zuerst (Komponenten, Ende-zu-Ende mit axe) |
| 3 | `react-reviewer`, `a11y-architect` | Oberfläche |
| 4 | `security-reviewer`, `silent-failure-hunter` | Token im Browser, Fehlerwege |
| 5 | `code-reviewer` | Prüfung ohne Vorwissen |

## Schritte

1. Plan mit `planner` und `architect`, Sirats Freigabe.
2. Tests zuerst, dann bauen im TDD-Ablauf.
3. `/review`, `/verify`, Vorführung am Gerät, `/handoff`.

## Plan (Phase 1, 2026-10-20)

Erstellt von `planner`, geprüft von `architect` ([ADR 0037](../decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md), angenommen 2026-10-20). Kein Konflikt mit [FEST]; berührt [STACK] ADR 0025 (Punkte 1 und 5) und den offenen Punkt „Cookie-Dauer“ aus ADR 0035. Überwiegend `apps/web-staff`; Backend nur für Cookie-Dauer und Herkunftsprüfung.

| Schritt | Inhalt | Tests (zuerst rot) |
|---|---|---|
| S1 | API-Schicht in `apps/web-staff/src/api/`: `fetch` same-origin, Antworten mit Zod aus `@fluvo/schemas`, typisiertes Ergebnis je Status (401 · 423 · 429 · 400 · Netz) | Einheitstests Parsen und Status-Zuordnung |
| S2 | Tablet einrichten: Token einfügen (Standard), optional Link mit Token nur im Fragment `#token=…`, sofort aus der Adresse entfernt; Speicher localStorage; bei 401 auf die Personenliste löschen (ADR 0037 D1, D2) | Komponententests, Fragment wird gelesen und entfernt |
| S3 | Sitzung beim Start: `GET /api/session` → Hülle oder Anmeldeseite; Cookie-`maxAge` = verbleibende Serverfrist (höchstens 24 h, ADR 0037 D3) | API-Test `maxAge`; Komponententest 200/401 |
| S4 | „Wer arbeitet jetzt?“: Laden, Liste, leer, ganzseitig „Tablet nicht eingerichtet“ | Komponententests |
| S5 | PIN-Feld und Anmelden: falsche PIN, Sperre ohne Uhrzeit, Drossel, keine Verbindung — Wortlaut nach Prototyp; danach `GET /api/session` | Komponententests aller Fehlerwege |
| S6 | Angemeldete Hülle: Person im Kopf mit „seit“ in Restaurant-Zeitzone, Navigationsleiste je Rolle (heute „Bestellungen“), „Nicht du? Abmelden“, Sitzung abgelaufen | Komponententests |
| S7 | Herkunftsprüfung auf zustandsändernde POSTs: 403 nur bei positivem Fremd-Signal (`Origin` ≠ eigene Herkunft per `Host`, oder `Sec-Fetch-Site: cross-site`); fehlendes Signal lässt durch (Betreiber-Bootstrap, Seed); GET/HEAD/OPTIONS ausgenommen (ADR 0037 D4) | API-Tests fremd · gleich · ohne Signal |
| S8 | Ende-zu-Ende mit Playwright und axe gegen den echten Server mit `pnpm seed`: einrichten, anmelden, falsche PIN, Sperre, Neuladen, abmelden, nicht eingerichtet | `e2e/anmelden.spec.ts` |

Kein Router, keine Zustands-Bibliothek, keine neue Abhängigkeit. Wächter in Phase 4: `react-reviewer`, `a11y-architect`, `security-reviewer`, `silent-failure-hunter`, `code-reviewer`, ggf. `type-design-analyzer`.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor (`planner`, geprüft von `architect`, Blocker Herkunftsprüfung eingearbeitet), **Sirat hat freigegeben** am 2026-10-20 mit ADR 0037 und allen Empfehlungen
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (2026-10-20, `tdd-guide`, von Jarvis nachgeprüft): neu `apps/web-staff/src/api/auth.test.ts` (Modul fehlt), `App.anmelden.test.tsx` (Module fehlen), `apps/api/test/auth-login-cookie.db.test.ts` (kein `Max-Age`), `origin-check.test.ts` (2 × 401 statt 403; Durchlass-Fälle schon grün), `e2e/anmelden.spec.ts` (Einrichtungsseite fehlt); angepasst, weil die Hülle erst nach gültiger Sitzung erscheint: `App.shell.test.tsx`, `App.test.tsx`
- [x] 3 · Bauen — Tests grün (2026-10-20, von Jarvis nachgeprüft): `pnpm check` grün (775 Unit und Oberfläche, 914 DB + 11 übersprungen), `pnpm test:e2e` 6/6 (Anmelden mit axe, Hülle), `pnpm demo` grün; keine neue Abhängigkeit. Abweichung zur Prüfung: Die App prüft Antworten mit eigenen Wächtern statt Zod, weil Zod beim Start eine CSP-Verletzung auslöst. Test-Korrekturen: Wettlauf im eigenen E2E-Sperrtest, erwartetes 401 im Konsolen-Filter von `e2e/shell.spec.ts`
- [x] 4 · Prüfen — `/review` (2026-10-20) ohne Vorwissen durch `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `silent-failure-hunter`, `type-design-analyzer`, `tenant-isolation-guard`. **Blocker:** Fehler beim Laden der Personen erscheint als „Noch niemand angelegt“; Serverfehler, kaputte Antwort oder hängende Verbindung lassen Start, Personenliste und Anmelden stumm hängen. Wichtig: Doppel-Anmeldung und veraltetes Login-Ergebnis, Abmelden bei Serverfehler wirkungslos, nicht speicherbarer Gerätecode ohne Hinweis, Einrichtungslink überschreibt vorhandenen Code still, Fokusführung, Enter-Taste, dauerhafte Alarm-Region, zweite Definition der Antwortformen (Zod mit `jitless` möglich). **Zurück nach Phase 2/3** auf Sirats Ansage (2026-10-20): alle Punkte, Zod mit `jitless` statt eigener Wächter; Sentry nicht (Q52). Sicherheit und Mandantentrennung ohne Blocker. **Zweite Runde** (`silent-failure-hunter`, `react-reviewer`, `a11y-architect`, `code-reviewer`): Blocker keine, alle Befunde der ersten Runde geschlossen; neu wichtig: Zeitlimit erscheint als „Keine Verbindung“, Knopf-Layout `.empty__acts` fehlt (Überlauf bei 360 px), Einrichten ohne Code stumm, Fehlerbereich der Personenliste ohne Namen — auf Sirats Ansage nachgebessert, dazu Überschriften der Fehlerflächen, Fokus im Notfall-Bildschirm, keine doppelte Fehleransage, Abmelden während der Anfrage gesperrt. Stehen gelassen: breite Fanglinie für unbehandelte Fehler, Neu-Anbinden der Tastatur-Abfrage. Nachcheck `a11y-architect` und `silent-failure-hunter`: Blocker keine; Sofort-Sperre gegen Doppeltipp auch auf „Anmelden“ nachgezogen, Abmelden auch nach unerwartetem Wurf wieder bedienbar
- [x] 5 · Verifizieren — 2026-10-20: `pnpm check` grün (804 Unit und Oberfläche, 914 DB + 11 übersprungen, Prozess-Spuren 0, depcruise 465 Module 0), `pnpm test:e2e` 11/11 (axe hell und dunkel, Fehler-, Leer- und Ablaufzustände, 360 px ohne seitliches Scrollen, CSP ohne Verletzung mit Zod `jitless`), `pnpm demo` grün, `pnpm audit --prod` ohne Befund; Abdeckungszahl misst nur das Unit-Projekt (Oberflächentests und DB-Tests zählen nicht hinein); `security-reviewer` auf den Endstand: keine Blocker
- [x] 6 · Vorführen und Sichern — Sirat hat abgenommen am 2026-10-20 (Server per HTTPS auf der WLAN-Adresse, Chrome am Entwicklungsrechner; dabei sichtbar geworden: der Service Worker hielt die alte Fassung fest, bis neu geladen wurde → Q63). Der händische Barrierefreiheits-Durchgang (nur Tastatur, Vorleser, 200 % Zoom) ist nicht dokumentiert; Liste dafür im Ergebnis

## Braucht von Sirat

- ~~Freigabe des Plans~~ — **freigegeben von Sirat am 2026-10-20** (ADR 0037 D1–D4, Navigationsleiste nur „Bestellungen“, ohne Internet nur Hinweis).

## Ergebnis

Erste echte Seite der Annahme-App: Tablet einrichten (Code einfügen, optional Link mit `#token`, Nachfrage bei abweichendem Code), „Wer arbeitet jetzt?“, PIN-Feld mit allen Fehlerwegen (falsche PIN, Sperre, Drossel, Zeitlimit, keine Verbindung, Serverfehler), angemeldete Hülle mit Person, „seit“ und Navigationsleiste, Abmelden, Sitzung abgelaufen; letzte Fanglinie „Etwas ist schiefgelaufen“. Server: Cookie bis zum Ende der Serverfrist, Herkunftsprüfung auf zustandsändernde Anfragen ([ADR 0037](../decisions/0037-anmelde-oberflaeche-geraetetoken-cookie-dauer-csrf.md)). Antworten werden mit den Zod-Schemas geprüft, Zod läuft im Browser mit `jitless` unter der strengen CSP. Keine neue Abhängigkeit.

**Offen:** händischer Barrierefreiheits-Durchgang am Gerät (Tastatur, Vorleser, 200 % Zoom, Sonnenlicht); zweites Gerät (Q64); Aktualisierung der App auf Dauer-Geräten (Q63, in Chrome beobachtet); Geräte-Token als HttpOnly-Cookie vor dem Internet-Betrieb (ADR 0037); keine Fehlermeldung an einen Dienst (Q52). **Lücke für den echten Betrieb:** Personen anlegen, PIN vergeben und Tablets registrieren geht nur über die Schnittstelle — es fehlt die Inhaber-Seite „Mitarbeiter und Geräte“ und der Mail-Versand der Einladung. Folge-Scheibe im Epic: AP-065 (Übersicht-Leseweg).
