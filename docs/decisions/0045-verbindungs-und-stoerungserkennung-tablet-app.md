# 0045 · Verbindungs- und Störungserkennung der Tablet-App: wann die Annahme auf Papier umstellt (AP-070 Teil E-b1)

- **Status:** angenommen — fachliche Punkte 1–4 (Sirat, 2026-10-29); technische Punkte 5–8 vorgeschlagen von Jarvis (2026-10-29), bestätigt von Sirat (2026-10-30)
- **Datum:** 2026-10-30
- **Stufe:** [STACK] — konkretisiert ADR [0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) (Internetausfall → Papier) um die Frage, **woran** die App den Ausfall erkennt; berührt [FEST] Regel 5 (Beträge nur vom Server), Regel 6 (Mandantentrennung) und Regel 8 (keine Personendaten in Logs). **Keine [FEST]-Entscheidung wird neu verhandelt.**
- **Entschieden von:** Sirat (Punkte 1–4, Planfreigabe Teil E und Vorführung E-b1, 2026-10-29); Punkte 5–8 Jarvis nach fünf Prüfrunden. Einzelheiten in [AP-070](../arbeitspakete/AP-070-handannahme-oberflaeche.md), Abschnitt „Plan Teil E Robustheit“.

## Anlass

ADR 0013 legt fest, dass der Pilot beim Internetausfall auf Papier arbeitet und die Tablet-App ohne Netz nichts anlegt. Offen war, **woran** die App erkennt, dass sie auf Papier umstellen muss, und wann sie wieder zurückschaltet. Der Browser meldet „offline“ zuverlässig nur bei getrenntem WLAN; in einem WLAN ohne Internet oder hinter einer Anmeldeseite (Hotel-/Gast-WLAN) meldet er „online“. Zudem kann der Server selbst gestört sein (Datenbank nicht erreichbar), während das Netz steht. Am Gerät (2026-10-30, Datenbank nach Neustart aus) zeigte sich, dass genau dieser Fall vorkommt.

## Entscheidung

**Fachlich (Sirat, 2026-10-29):**

1. **Offline keine Summe.** Ohne Verbindung zeigt `/neu` keinen Betrag — auch nicht die letzte Server-Summe — und sendet weder Vorschau noch Anlage (Regel 5). Hinweis „auf Papier aufnehmen“, Anlegen gesperrt mit sichtbarem Grund.
2. **„Server gestört“ gilt wie offline.** Antwortet fluvo mit 5xx bzw. ist die Datenbank nicht erreichbar, verhält sich die App wie ohne Netz, nur mit eigenem Text („Server gestört.“).
3. **Nach der Rückkehr kein automatisches Senden.** Offene Eingaben bleiben stehen, mit dem Hinweis „schon auf Papier? verwerfen“ — **ohne Sperre**; wer sie trotzdem anlegt, sieht in der Bestätigung, dass der Papierzettel nicht zusätzlich weitergegeben werden soll.
4. **Übersicht zeigt offline eine Papier-Meldung; „+ Neue Bestellung“ bleibt nutzbar.** Bewusste Abweichung vom Prototyp (nach ADR [0044](0044-prototyp-abgleich-in-jeder-oberflaechen-pruefung.md) benannt).

**Technisch (Jarvis, 2026-10-29; bestätigt von Sirat 2026-10-30):**

5. **Vier Zustände in der App:** `online` · `checking` · `offline` · `degraded` (gestört), als reiner Reducer (`apps/web-staff/src/connectivity/`). `navigator.onLine` darf nur „sofort offline“ auslösen. Jede Anfrage meldet ihren Ausgang über ein Transport-Signal; ein Netzfehler, ein Zeitlimit oder ein 5xx löst **eine** Prüfung `GET /api/health` aus. **Nur `200` mit `{ ok: true }` zählt als erreichbar** — ein 429 oder eine fremde Antwort (Anmeldeseite) gilt als nicht erreichbar. Zurück nach `online` geht es nur über eine gelungene Prüfung. Geprüft wird nur, solange offline oder gestört (Takt 10 s, `online`-Ereignis, Fokus, Rückkehr in den Tab), **nie regelmäßig im Online-Betrieb**.
6. **`GET /api/health` berührt die Datenbank.** Die Route fragt `select 1` über `pingDatabase` (`packages/db/src/ping.ts`) **ohne Tenant-Kontext** — sie liest keine Tabelle und keine Mandantendaten (Ausnahme von „alles über `withTenant`“, siehe Skill `fluvo-multi-tenant`). Zeitlimit 1,5 s; antwortet die DB nicht, `503 { ok: false }` mit `Retry-After`. Nach außen gehen keine Details, geloggt wird nur der Fehlername.
7. **Schutz der öffentlichen Route ohne neuen Dienst:** je Prozess höchstens eine laufende Prüfung (Single-Flight), Ergebnis 1 s gemerkt; ein hängender Ping sperrt neue Prüfungen höchstens 30 s. Bremse **120/min je IP, ohne globalen Deckel**. Eine gebremste Anfrage bekommt **kein 429**, sondern das gemerkte Ergebnis, sofern es höchstens 15 s alt ist, sonst 503 — so verdeckt eine geteilte IP (NAT) keinen echten Ausfall und meldet nie ein veraltetes „ok“. Die IP ist nur Schlüssel im Prozessspeicher und wird nie geloggt (ADR 0035 Punkt 5).
8. **Pool-Zeitlimits, damit „gestört“ überhaupt erkannt wird:** `connectionTimeoutMillis` 5 s, `query_timeout` = `statement_timeout` + 5 s, TCP-Keepalive (10 s Anfangsverzögerung), `pool.on('error')` gegen Prozessabsturz durch Fehler ruhender Verbindungen. Das Verwerfen kaputter Verbindungen in Transaktionen folgt mit [AP-076](../arbeitspakete/AP-076-db-verbindung-verwerfen.md).

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Prüfung über `/api/health` mit DB-Berührung (gewählt)** | erkennt Netzausfall, Anmeldeseite und gestörten Server mit einem Weg | öffentliche Route, die die DB berührt → Single-Flight, Merker und Bremse nötig |
| Nur `navigator.onLine` | einfach, kein Server-Weg | meldet „online“ im WLAN ohne Internet und hinter Anmeldeseiten; erkennt keinen gestörten Server |
| Regelmäßige Prüfung auch online (Herzschlag) | Ausfall fällt auch ohne Anfrage auf | dauernde Last auf allen Tablets; der Herzschlag gehört zur KI-Pause aus ADR 0013 Punkt 1 (eigene Scheibe) |
| Gestört als eigener Zustand mit Weiterarbeit | weniger Papier bei kurzen Störungen | unklare Beträge und Anlagen bei halb funktionierendem Server — widerspricht Regel 5 und ADR 0043 |
| 429 an gebremste Prüfungen | übliches Muster | hinter geteilter IP wäre ein 429 ein „nicht erreichbar“ ohne echten Ausfall bzw. verdeckte einen echten |
| Letzte Server-Summe offline anzeigen (F-e) | Annahme kann einen Betrag nennen | Betrag nicht mehr vom Server bestätigt (Regel 5); von Sirat verworfen |

## Folgen

- Gebaut in `apps/web-staff/src/connectivity/`, `apps/web-staff/src/api/health.ts`, `apps/api/src/routes/health.ts`, `packages/db/src/ping.ts`, `packages/db/src/pool.ts` (AP-070 E-b1, Stand 2026-10-30 nicht eingecheckt).
- ADR 0035 „Wann neu bewerten“: der Punkt „`/api/health` mit DB-Berührung“ ist damit erledigt; neu vor dem ersten Internet-Deployment: `trustProxy` eng auf die Proxy-Adresse (sonst ist `request.ip` die Proxy-IP bzw. fälschbar), Bremsschlüssel bei IPv6 auf das /64-Netz (Nachtrag in ADR 0035).
- Die Anmeldeseite und „Tablet einrichten“ nutzen den Verbindungszustand noch nicht (zeigen bei Störung nur „Etwas ist schiefgelaufen“) → AP-070 Teil E.
- Ein Fehler in einem Zuhörer des Transport-Signals landet nur in der Browser-Konsole (Fehlerart, keine Inhalte) → Q76.
- Die automatische KI-Pause aus ADR 0013 Punkt 1 (Server erkennt, dass das Tablet nicht erreichbar ist) ist hiervon **nicht** gelöst; sie braucht einen Herzschlag vom Tablet zum Server und kommt mit der Voice-Scheibe.
- Skills nachgezogen: `fluvo-offline-pwa` (Verbindungszustand), `fluvo-multi-tenant` (Ausnahmen ohne Tenant-Kontext).

## Nachtrag 2026-10-31 (AP-070 Teil E-b2, Übersicht und „Heute")

Teil E-b2 wendet die Störungserkennung auf die Seiten mit Listen an (Übersicht, „Heute"):

- **Liste bleibt stehen und wird gekennzeichnet.** Scheitert ein Neuladen, zeigt die Seite weiter die zuletzt geladene Liste statt einer leeren Fläche. Online ein ruhiger Hinweis („Liste nicht aktuell." / „Neu laden hat nicht geklappt."), offline/gestört **genau ein** Papier-Hinweis als benannter Bereich mit dem letzten geladenen Stand (nicht zusätzlich eine zweite Fehlerfläche „Keine Verbindung.").
- **Bei Rückkehr offline/gestört → online** lädt die Seite **einmal still neu** (die Liste kann veraltet sein), ohne eigene Ansage.
- **Pro Tipp genau eine Ansage.** Jeder Abruf trägt beim Auslösen einen Stempel der Verbindungswechsel; wechselt die Verbindung während des Abrufs, spricht nur die Hülle, und die Seite sagt das Scheitern nicht zusätzlich an. Scheitert ein Neuladen per Hand ohne Verbindungswechsel (z. B. 4xx), sagt die Seite einmal je Tipp kurz an; nur ein automatisches Neuladen bleibt still.
- **Gemeinsame Regeln** für Ansage und Still-Neuladen liegen in `apps/web-staff/src/connectivity/page-reload.ts` (ein Stempel je Abruf statt mehrerer Zähler/Merker je Seite), von Übersicht und „Heute" geteilt.

Entschieden von Sirat am 2026-10-31 (fünf Punkte: Hinweis offline ausgeblendet, solange die Papier-Meldung steht; einmalige Ansage bei gescheitertem Neuladen per Hand; nur eine Ansage auf „Heute" bei „Neu laden" ohne Netz; „Liste bleibt" auch nach Befehlen wie Quittieren/Beenden/Stornieren; „Heute" im Ausfall ohne zweite Fehlerfläche) und Jarvis-Auslegungen im Sinne von „eine Ansage"; Einzelheiten in [AP-070](../arbeitspakete/AP-070-handannahme-oberflaeche.md), Abschnitt „E-b2 Paket 3".

## Wann neu bewerten

- Vor dem ersten Internet-Deployment oder mit mehreren Server-Instanzen (Merker und Bremse sind prozesslokal; Reverse-Proxy bestimmt die echte Client-IP).
- Wenn die KI-Pause gebaut wird (Herzschlag des Tablets könnte die Prüfung im Online-Betrieb ersetzen).
- Wenn eine Offline-Warteschlange als Arbeitsweg kommt (ADR 0013 neu bewertet).
- Wenn sich im Pilotbetrieb Fehlalarme („gestört“ ohne echten Ausfall) oder zu späte Erkennung zeigen (Zeitlimits, Takt).
