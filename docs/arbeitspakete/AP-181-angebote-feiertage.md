# AP-181 · Angebote S7: Feiertage als Geltung

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („Mach alle Scheiben fertig nacheinander“)
- **Phase:** —
- **Rang:** 2.939914 — Nutzen: „Sonntag und Feiertag“ greift auch am Feiertag unter der Woche; hängt an AP-180
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** 2026-11-19

## Ziel

> Als Inhaber will ich ein Angebot auch an Feiertagen gelten lassen, damit mein Feiertagsangebot an einem Feiertag unter der Woche von selbst greift.

Die Feiertage trägt der Inhaber selbst ein (Sirat, 2026-11-17). Maßgeblich ist der Betriebstag der Bestellung.

**Vorführung:** Sirat trägt einen kommenden Mittwoch als Feiertag ein, legt „Sonntag und Feiertag“ an, bestellt für diesen Mittwoch vor und sieht den Angebotspreis. Er löscht den Feiertag: Eine neue Vorschau hat den Preis nicht mehr, die angelegte Bestellung behält ihn.

## Einordnung

- **Berührt:** ADR 0065 (Form der Feiertage war dort offen), ADR 0022 (Bestellung bleibt eingefroren), Regel 6 (neue Tabelle mit `tenant_id` und RLS)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Schließtage und Öffnungsregel (FA-18) bleiben unverändert; automatische Feiertagsliste; Kombi

## Abnahmekriterien

- [x] Ein Angebot gilt an Wochentagen, an Feiertagen oder an beidem; ohne beides lehnen Server und Datenbank es ab
- [x] Es zählt der Betriebstag der Bestellung, auch bei Vorbestellung und nach Mitternacht
- [x] Angelegte Bestellungen ändern sich nie durch Feiertags-Einträge
- [x] Nur der Inhaber pflegt Feiertage; jede Änderung steht im Protokoll, nur mit Kennung und Datum
- [x] „Nur Feiertag“ ohne kommenden Feiertag zeigt einen Hinweis in der Liste
- [x] Zwei-Tenant-Test je neuer Abfrage und Route; Öffnungsregel unberührt
- [x] Prototyp-Abgleich; `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung (erledigt) |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-design-system` | Tests zuerst, Umsetzung |
| 3 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `react-reviewer`, `a11y-architect` | Prüfen |

## Schritte

Plan vom `planner` (2026-11-18). Befund: `closures` kennt „Feiertag“ nur als geschlossenen Tag ohne Namen; das taugt nicht für „geöffnet mit Feiertagspreis“. Deshalb eine eigene Tabelle der Feiertage und ein Merkmal am Angebot.

1. Datenbank: Merkmal am Angebot, Tabelle der Feiertage, Rechte.
2. Rechenregel: Wochentag oder eingetragener Feiertag.
3. Befehle: Angebot mit Feiertag anlegen und ändern; Feiertag eintragen und entfernen.
4. Lesen, Routen, Protokoll; Hinweis ohne kommenden Feiertag.
5. Entwurf im Prototyp, dann die App: Wahl „Feiertag“ im Blatt, Abschnitt „Feiertage“.

Entschieden von Sirat am 2026-11-18: Pflege auf der Seite „Angebote“; ein Feiertag kommt nur dazu und schaltet kein Wochentags-Angebot ab. Bauannahmen: Bezeichnung freiwillig; kein Eintrag in die Vergangenheit; nur der Inhaber trägt ein. Technische Grenze (Jarvis, aus der Sicherheitsprüfung): Feiertage höchstens zwei Jahre im Voraus, damit die Liste nie unbegrenzt wächst.

Alle Schritte gebaut, Migration 0044. Offen nach der Prüfung (kein Blocker):

- Eintragen ist eine Zeile auf der Seite mit Rückfrage beim Entfernen, kein Blatt wie bei den Öffnungszeiten (so im Prototyp).
- Kommt die Antwort erst nach dem Verlassen der Seite, lädt die App noch einmal die Liste; es geht nichts Schreibendes hinaus.
- **Ungeprüft:** Aussehen im Browser (hell, dunkel, 641–900 px mit offener Rückfrage, lange Bezeichnung), natives Datumsfeld und Vorleser am Gerät.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`; **Sirat am 2026-11-18: ohne Freigabe je Scheibe bauen**
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (je Schritt durch `tdd-guide`)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `database-reviewer`, `code-reviewer` (zweimal), `security-reviewer`, `react-reviewer` (zweimal), `a11y-architect` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` in der CI grün; `pnpm audit --prod` ohne Befund; keine Geheimnisse im Diff; Zwei-Tenant-Tests für die neuen Routen vorhanden
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-19 (lokal im Browser)

## Braucht von Sirat


## Ergebnis

Gemergt als #219 (Migration 0044), von Sirat am 2026-11-19 vorgeführt und bestätigt: Feiertag eintragen, Vorbestellung mit Angebotspreis, nach dem Löschen behält die angelegte Bestellung ihren Preis. Offene Reste stehen oben unter „Offen nach der Prüfung“.
