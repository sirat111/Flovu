# AP-207 · Betreiber-Bereich S2a: Konten, Server-Befehle, Anmeldung im Hintergrund

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-09 · **Zuletzt geändert:** 2026-12-09
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-09
- **Phase:** Sichern
- **Rang:** 5.53 — Risiko: der Zugang zum Betreiber-Bereich ist das Schloss vor allen Vertrags- und Rechnungsdaten
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-09 · **Fertig am:** 2026-12-09

## Ziel

> Als Betreiber will ich mich mit Passwort und zweitem Faktor anmelden und mein Konto nur per Befehl auf dem Server verwalten, damit niemand über das Internet ein Konto anlegen oder zurücksetzen kann.

Danach gibt es Betreiber-Konten mit Passwort und Code aus der Authenticator-App, die Befehle zum Anlegen, Zurücksetzen, Sperren und Freigeben, und die Anmelde-Routen samt Sitzung. Noch ohne Seite im Browser und noch nicht auf dem Server.

**Vorführung:** Sirat legt lokal im Terminal ein Konto an (Passwort verdeckt, Schlüssel als Text in die App), meldet sich per Demo-Schritt an, sieht die Pause nach falschen Passwörtern, die harte Sperre nach falschen Codes, gibt das Konto per Befehl frei und meldet sich ab. Dazu das Protokoll ohne Namen und Geheimnisse.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Ausnahme ADR 0069), Regel 7 (Protokoll nur anfügen), Regel 8 · [STACK] ADR 0069, ADR 0071, ADR 0060 (neue Fehlerart für die Meldung) · [OFFEN] Q112
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Anmelde-Seite (AP-208), eigene Adresse, Zertifikat und Einspielen (AP-209), Kundenliste und Vertrag

## Abnahmekriterien

- [x] ADR 0071 ist von Sirat angenommen, bevor Phase 2 beginnt — angenommen 2026-12-09
- [x] Neue Migration: Konto-Spalten für Anmeldename, Passwort-Hash, verschlüsseltes Geheimnis des zweiten Faktors, letzter Code-Schritt, Sperre, Abschaltung; Rechte je Spalte; Protokoll mit Konto-Bezug und fester Liste der Handlungen (Schema und Datenbank-Regel)
- [x] Test: Passwort unter 16 Zeichen wird abgelehnt; es wird nur als Hash gespeichert und nie ausgegeben
- [x] Test: Der Code gilt nach RFC 6238 mit einem Schritt Spielraum; derselbe Code gilt kein zweites Mal
- [x] Test: 10 falsche Passwörter in Folge von einer Herkunft → 15 Minuten Pause nur für diese Herkunft; eine andere Herkunft kann sich weiter anmelden
- [x] Test: 5 falsche Codes bei richtigem Passwort → Konto gesperrt, bis der Befehl freigibt; die Sperre übersteht einen Neustart
- [x] Test: Die gemeinsame Obergrenze zählt nur Fehlversuche; wird sie erreicht, entsteht eine Meldung
- [ ] Test: Jede fehlgeschlagene Anmeldung bekommt dieselbe Antwort und leistet dieselbe Arbeit, gleich aus welchem Grund — geprüft: gleiche Antwort, je Zweig genau eine Passwort- und eine Code-Prüfung; nicht geprüft: die Antwortzeit, sie wird auf dem Server gemessen (AP-209)
- [x] Das Protokoll unterscheidet den Grund eines Fehlversuchs (Passwort, Code, gesperrt), ohne Namen
- [x] Eine Importregel verhindert, dass Routen die Konto-Schreibfunktionen der Befehle erreichen; ein Gegenbeispiel macht die Prüfung rot
- [ ] Gemessen: Speicherspitze, wenn ein Konto-Befehl und eine Anmeldung gleichzeitig laufen, bleibt unter dem Limit des Containers — nicht geprüft: braucht den Container, steht als Kriterium in AP-209
- [x] Test: Sitzung endet nach 30 Minuten ohne Anfrage und spätestens nach 8 Stunden; ein Zurücksetzen oder Sperren per Befehl beendet laufende Sitzungen
- [x] Test: Die Routen antworten nur unter dem Betreiber-Rechnernamen, sonst 404; schreibende Anfragen ohne passende Herkunft werden abgelehnt
- [x] Test: Betreiber-Routen erreichen keine Restaurant-Daten; Restaurant-Sitzungen erreichen keine Betreiber-Routen
- [x] Befehle anlegen, Passwort neu, zweiter Faktor neu, freigeben, abschalten, Status laufen lokal als eigener Prozess neben dem Programm; jeder schreibt eine Protokollzeile. Dass das Programm-Image sie enthält und der gezeigte Schlüssel nicht im Container-Protokoll steht, belegt AP-209
- [x] Log, Protokoll, Fehlermeldungen und URLs enthalten weder Anmeldename noch Passwort, Code, Token oder Quell-Adresse
- [x] Keine neue Abhängigkeit
- [x] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide` + Skills `fluvo-multi-tenant`, `fluvo-compliance` | Tests zuerst: Krypto-Bausteine, Sperren, Sitzung, Routen |
| 2 | Umsetzung | Migration, Kern-Befehle, Server-Befehle, Routen |
| 3 | `code-reviewer`, `database-reviewer`, `type-design-analyzer` | Prüfung ohne Vorwissen |
| 4 | `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` | Wächter: Anmeldung, Trennung, Protokoll, verschluckte Fehler |
| 5 | `doc-updater`, `code-erklaerer` | Regeln, Skill, Code-Übersicht |

## Schritte

1. Migration: Konto-Spalten, Spaltenrechte, Protokoll mit Konto-Bezug und fester Handlungsliste.
2. Eigener Typ für Betreiber-Transaktionen; Testort für Betreiber-Code in der Importprüfung.
3. Bausteine für Passwort-Hash, Code-Prüfung und Verschlüsselung des Geheimnisses; Uhr und Zufall hereingereicht.
4. Kern-Befehle: Konto anlegen, anmelden, sperren, freigeben, zurücksetzen.
5. Server-Befehle im Programm-Container.
6. Routen `/api/operator/*` mit Sitzungen im Arbeitsspeicher, Rechnername- und Herkunftsprüfung.
7. Demo-Schritt in `pnpm demo`.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner` liegt vor, ADR 0071 angenommen, **Sirat hat freigegeben** am 2026-12-09
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Migration, Schemas und die Eingänge `@fluvo/core/operator-auth` und `operator-account-admin` fehlen (2026-12-09); fünf bestehende Tests an die feste Handlungsliste und den Konto-Bezug angepasst
- [x] 3 · Bauen — Tests grün laut Bau-Lauf (Einheit und Datenbank), drei fehlende Tests nachgezogen; ganze Kette steht in Phase 5 aus
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `database-reviewer`, `type-design-analyzer`, `security-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `silent-failure-hunter` (ohne Vorwissen), Blocker: keine; Funde behoben und nachgeprüft
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (2026-12-09) · `security-reviewer` ohne Blocker · `pnpm audit --prod`: dieselben drei Meldungen wie zuvor in einer Abhängigkeit der API, nicht aus diesem Paket — Sirats Entscheid offen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung (`pnpm demo:betreiber:throwaway`) bestätigt am 2026-12-09; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Freigabe und Code-Ansage: erteilt 2026-12-09
- Lokal zwei neue Einstellungen in der Umgebungsdatei (Betreiber-Rechnername, Schlüssel für das Geheimnis des zweiten Faktors) und ihre Namen in `.env.example` — vor der Vorführung

## Ergebnis

Konten mit Passwort und Code aus der App, Sperren, Sitzungen, Anmelde-Wege unter eigenem Rechnernamen und die Konto-Befehle stehen (Migration 0057, [ADR 0071](../decisions/0071-betreiber-zugang.md)). Sirat hat die Vorführung am 2026-12-09 bestätigt. Vorgeführt wurde der automatische Demo-Schritt; das Anlegen von Hand geht erst im Hauptordner mit den zwei neuen Einstellungen.

Offen:

- AP-209: Antwortzeit der Fehlerfälle messen; Speicher bei gleichzeitigem Befehl und Anmeldung messen; Befehle ins Programm-Image; Container-Protokoll auf den gezeigten Schlüssel prüfen; der Türsteher darf die Herkunft nicht fälschbar durchreichen
- AP-208: Die Seite schickt beim Abmelden einen JSON-Body; lokaler Weg mit zwei Rechnernamen ohne HTTPS ist ungeklärt
- Nicht gebaut: eigene Typen für Schlüssel und Geheimnis (nur Längenprüfung); das Feld `code` wird im Log nicht geschwärzt, weil dort Fehlercodes stehen
- Ist der Schlüssel falsch eingestellt, löst jeder Anmeldeversuch eine interne Meldung aus, ohne Bremse gegen Wiederholungen
- Ein späterer Befehl zum Wiedereinschalten eines Kontos muss die Marke der Zugangsdaten ebenfalls verändern
- Vor echten Daten: Aufbewahrung des Protokolls (Q112), Schutzmaßnahmen im Verarbeitungsverzeichnis
- `docs/open-questions.md` liegt an seiner Wortgrenze
