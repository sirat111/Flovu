# AP-212 · Betreiber-Bereich S3a: Verzeichnis der Restaurants und gemeinsame Bausteine

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-10
- **Phase:** Sichern
- **Rang:** 5.56 — Notwendigkeit: ohne diesen Schritt überschreiben sich Preisliste, Vertrag und Rechnungsdaten in der Datenbank und lassen sich nicht nebeneinander bauen
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-10 · **Fertig am:** 2026-12-10

## Ziel

> Als Betreiber will ich, dass der Bereich jedes Restaurant kennt, ohne die Restaurant-Tabelle zu lesen, damit Kundenliste, Vertrag und Rechnungsdaten darauf aufbauen können.

Danach gibt es ein schmales Verzeichnis (Kennung, Anzeigename, Anlagedatum), das mit jedem Restaurant entsteht. Dazu drei Bausteine, die die folgenden Scheiben brauchen: Sitzungsprüfung für Betreiber-Wege, Protokoll mit Kunden-Kennung, Rechte-Wächter für Betreiber-Tabellen mit Restaurant-Kennung.

**Vorführung:** Sirat legt lokal ein Restaurant an und sieht im Terminal, dass der Betreiber-Zugang es im Verzeichnis findet; der Zugriff auf die Restaurant-Tabelle wird weiter abgelehnt.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Klarstellung in ADR 0069, Nachtrag „Verzeichnis“), Regel 8 · [STACK] ADR 0069, ADR 0071 §6 (Protokoll) · [OFFEN] Q98, Q112
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Kundenliste als Seite, Preisliste, Vertrag, Rechnungsdaten, jede Oberfläche

## Abnahmekriterien

- [x] Nachtrag zu ADR 0069 liegt vor (Verzeichnis, zwei Sorten Betreiber-Tabellen) — 2026-12-10; die Zeile schreibt die Wartungsrolle beim Anlegen
- [x] Test: Beim Anlegen eines Restaurants entsteht die Verzeichniszeile in derselben Transaktion; schlägt das Anlegen fehl, gibt es keine Zeile
- [x] Test: Bestehende Restaurants haben nach der Migration eine Zeile
- [x] Test (zwei Restaurants): Der Betreiber-Zugang liest beide Zeilen, kann sie nicht ändern und liest die Restaurant-Tabelle weiterhin nicht
- [x] Test: Ein Restaurant schreibt und liest nie die Zeile eines anderen
- [x] Test: Wird ein Restaurant gelöscht, bleibt seine Verzeichniszeile bestehen
- [x] Der Rechte-Wächter kennt beide Sorten Tabellen; der Umbau-Läufer prüft die neue Tabelle mit
- [x] Die Sitzungsprüfung ist ein eigener Baustein; die Anmelde-Wege benutzen ihn, ihr Verhalten ist unverändert (bestehende Tests grün)
- [x] Das Protokoll kann eine Kunden-Kennung tragen; die Handlungen für Preisliste, Vertrag und Rechnungsdaten sind in Schema und Datenbank angelegt, ein Test hält beide Listen gleich
- [x] Nachtrag zu ADR 0071 §6 liegt vor (neue Spalte, neue Handlungen) — von Sirat zugestimmt 2026-12-10
- [x] `pnpm check` grün — `pnpm check:throwaway` auf dem Endstand

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Nachträge ADR 0069 und ADR 0071 |
| 2 | `tdd-guide`, Skill `fluvo-multi-tenant` | Tests zuerst: Verzeichnis, Rechte, Protokoll |
| 3 | Umsetzung | Migration, Anlege-Weg, Bausteine |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Prüfung ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Doku, Code-Übersicht |

## Schritte

1. Nachträge zu ADR 0069 und ADR 0071.
2. Migration: Verzeichnis-Tabelle mit Rechten und Nachtrag bestehender Restaurants; Protokoll bekommt Kunden-Kennung und die neuen Handlungen.
3. Anlege-Weg des Restaurants schreibt die Verzeichniszeile mit.
4. Rechte-Wächter und Umbau-Läufer auf zwei Sorten Tabellen erweitern.
5. Sitzungsprüfung aus den Anmelde-Wegen herauslösen; je Bereich künftig eine eigene Routen-Datei.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-10
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Tabelle, Spalte, Lesefunktion und Baustein fehlten
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `database-reviewer`, `tenant-isolation-guard`, `code-reviewer`, `compliance-guard` (ohne Vorwissen), zweite Runde auf die Nachbesserung, Blocker: keine
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway` grün (16327 Einheiten-, 6385 Datenbank-Tests) · `security-reviewer` ohne Blocker, Audit drei bekannte Meldungen · Zwei-Restaurant-Tests und Rechte-Wächter vorhanden
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-10 (`pnpm demo:betreiber:throwaway`, Abschnitte 67–72); Doku und Skill nachgezogen

## Braucht von Sirat

- Entschieden 2026-12-10: Der Bereich kennt die Restaurants aus einem eigenen Verzeichnis („Weg C“), nicht über ein Leserecht auf die Restaurant-Tabelle
- Code-Ansage und Planfreigabe: erteilt 2026-12-10
- Entschieden 2026-12-10: Der Anzeigename im Verzeichnis kann geleert werden; Kennung und Anlagedatum bleiben
- Zustimmung zum Nachtrag in ADR 0071 (Kunden-Kennung im Protokoll, Namen der Handlungen): erteilt 2026-12-10

## Ergebnis

Entstanden: Migration 0058 (Verzeichnis `tenant_directory`, Kunden-Kennung und drei Handlungen im Protokoll), `createTenant` schreibt die Verzeichniszeile mit, Lesefunktion `listTenantDirectory`, Wartungsfunktion zum Leeren des Namens, allgemeiner Rechte-Wächter für Betreiber-Tabellen mit Restaurant-Kennung, geschützter Unter-Bereich für Betreiber-Wege, Vorführ-Abschnitte 67–72. Nachträge in ADR 0069 und ADR 0071.

Geprüft: `pnpm check:throwaway` grün; vier Prüfer in zwei Runden und `security-reviewer`, kein Blocker; Vorführung von Sirat bestätigt.

Abweichung vom Plan: Der Name ist leerbar (Sirat 2026-12-10). Die Wartungsfunktion unterscheidet „geleert“ nicht von „war schon leer“, weil die Wartungsrolle das Verzeichnis nicht lesen darf.

Offen:

- Einspielen nie im Sicherungsfenster: Die Migration sperrt kurz die Restaurant-Tabelle.
- Der Nachtrag bestehender Restaurants ist nur in einer zurückgerollten Transaktion getestet, nicht auf echten Daten.
- Wann der Name geleert wird, legt erst ein Löschweg für Restaurants fest; den gibt es noch nicht. Früher gelöschte Restaurants hätten keine Verzeichniszeile.
- Ein Restaurant mit leerem Namen erscheint im Verzeichnis als ungültiger Eintrag (nur Kennung) und muss von Hand berichtigt werden.
- Q98 und Q112 sind offen (Anwalt).
- Betreiber-Wege: GET liest nur; das steht im Skill, ein Test erzwingt es noch nicht.

Nebenbei behoben: Zwei Tests der Betreiber-App waren unter Last wackelig.
