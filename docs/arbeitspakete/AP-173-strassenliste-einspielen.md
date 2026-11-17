# AP-173 · Straßenliste für echte Restaurants einspielen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-16 · **Zuletzt geändert:** 2026-11-17
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-16 (Weg B mit Hinweis auf der Zonen-Seite)
- **Phase:** abgeschlossen
- **Rang:** 2.2825 — Notwendigkeit: ohne Befehl bleibt die Straßenliste im Pilot leer, das Personal bekommt keine Adressvorschläge
- **Epic:** AP-118
- **In Arbeit seit:** 2026-11-16 · **Fertig am:** 2026-11-17

## Ziel

> Als Betreiber will ich die Straßen der Postleitzahlen eines Restaurants mit einem Befehl in die Datenbank einspielen, damit das Personal beim Tippen einer Lieferadresse sofort Straßenvorschläge bekommt.

Heute lädt nur `pnpm seed` die erfundenen Test-Straßen. Danach holt Sirat für eine Liste von PLZ die Straßen aus OpenStreetMap (Werkzeug `tools/osm-streets`, gesendet wird nur die PLZ) und spielt die Datei mit einem Betreiber-Befehl ein: zuerst in der Pilot-Kopie, später auf dem Server im kurzlebigen Betreiber-Container (ADR 0059). Probelauf ohne Schreiben, Wiederholen ohne Dubletten. In der Annahme erscheinen wie heute nur Straßen der PLZ, für die das Restaurant eine aktive Lieferzone hat. Trägt der Inhaber eine PLZ ein, für die noch keine Straßen da sind, zeigt die Zonen-Seite einen Hinweis, damit fehlende Vorschläge nicht unbemerkt bleiben.

Entscheidung Sirat 2026-11-16: Weg B (Straßen je PLZ vom Betreiber eingespielt) statt A (ganz Deutschland vorab laden, später mit AP-035) oder C (Server holt selbst bei OSM, widerspricht ADR 0029).

**Vorführung:** Sirat holt die Straßen einer PLZ, macht den Probelauf, spielt sie in der Pilot-Kopie ein und tippt in der Annahme die ersten Buchstaben einer Straße dieser PLZ — die Vorschläge erscheinen. Ein zweiter Lauf meldet „0 neu, alle schon vorhanden“. Auf der Zonen-Seite des Inhabers steht bei einer PLZ ohne Straßen ein Hinweis; nach dem Einspielen verschwindet er.

## Einordnung

- **Berührt:** [FEST] ADR 0029 (gemeinsame Straßenliste ohne `tenant_id`, Schreiben nur über die Import-Rolle, Policy `streets_import`) · Regel 10 (Import kennt nur das neutrale CSV) · ADR 0026 und ADR 0059 (Betreiber-Skripte, Betreiber-Container auf dem Server) · [OFFEN] Q57 (ODbL-Weitergabe) · Abhängigkeit zu AP-155 (Betreiber-Schranke, PR #183) und AP-170 (Umbenennung der Variablen)
- **Business Brain:** keine Annahme berührt
- **Nicht Teil dieses Pakets:** vierteljährliche Aktualisierung (AP-035); Lieferzonen und Öffnungszeiten im Import (AP-121); Straßen entfernen, die es nicht mehr gibt; ganz Deutschland auf einmal (Streaming-Import)

## Abnahmekriterien

- [x] Ein Betreiber-Befehl liest eine Straßen-CSV und meldet ohne Schreib-Schalter nur, was er tun würde (Zeilen, PLZ, Fehler mit Zeile und Grund)
- [x] Mit Schreib-Schalter spielt er die Straßen ein, alles oder nichts; ein zweiter Lauf legt nichts doppelt an und sagt das
- [x] Er läuft nur mit der Import-Rolle (nie mit `fluvo_app`), nur gegen die eigene Datenbank oder im Betreiber-Container, nie unter einer Testkennung
- [x] Der Befehl meldet, für welche der eingespielten PLZ das Restaurant noch keine Lieferzone hat (dort erscheinen keine Vorschläge)
- [x] Die Zonen-Seite des Inhabers zeigt bei jeder aktiven Zone, deren PLZ keine Straßen in der Liste hat, einen Hinweis in Worten (nicht nur Farbe); der Hinweis steht zuerst im Prototyp und ist von Sirat gesehen (Okay zum Entwurf 2026-11-16)
- [x] Die Lieferzonen-Antwort trägt dafür nur ein Merkmal je Zone, keine Straßen; Zwei-Tenant-Test
- [x] Anleitung in `docs/entwicklung.md`: Straßen holen, Probelauf, Einspielen; CSV nie ins Repo
- [x] `pnpm check` grün (2026-11-17 nach der letzten Änderung: Unit 10187, DB 3648)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zuschnitt, Wiederverwendung von `importStreets` und der Betreiber-Schranke |
| 2 | `tdd-guide` + Skill `fluvo-multi-tenant` | Tests zuerst: Probelauf, Wiederholung, Rolle |
| 3 | Skill `fluvo-design-system`, `a11y-architect` | Hinweis zuerst im Prototyp `inhaber-lieferzonen`, dann im Code |
| 4 | `code-reviewer`, `database-reviewer`, `security-reviewer`, `tenant-isolation-guard`, `react-reviewer` | Prüfung ohne Vorwissen (Import-Rolle, Policy, Betreiber-Weg, Zonen-Seite) |
| 5 | `doc-updater`, `code-erklaerer` | Anleitung, Code-Übersicht |

## Schritte

Plan von `planner` (2026-11-16), ein Pull Request, Zweig erst nach dem Merge von PR #183 (braucht die Betreiber-Schranke `FLUVO_OPS_CONTEXT` und das ops-Image aus AP-155), vor dem Bau von AP-170:

1. `schemas`: `safeParseStreetCsv` mit typisiertem Ergebnis (alle kaputten Zeilen mit Zeile und Feld, keine Werte); `parseStreetCsv` nutzt es intern.
2. `core`: `postalCodesWithoutZone` neben der Straßensuche, mit derselben Zonen-Bedingung (`delivery_zones.postal_code`, nicht archiviert), Lesen über `withTenant` als `fluvo_app`.
3. `apps/api/ops`: Befehl `pnpm streets:import --file <datei|-> [--apply] [--tenant <id>]`. Probelauf ohne Datenbank: Zeilen, PLZ, Dubletten, Fehler (höchstens 20 gezeigt). `--apply` spielt als Migrator ein (ADR 0029), zweiter Lauf „0 neu“. Mit `--tenant` Meldung der PLZ ohne Lieferzone, ohne: „Lieferzonen nicht geprüft“. Ausgabe nur PLZ und Zahlen, nie Straßennamen. Obergrenze der Dateigröße. Auf dem Server kommt die Datei per stdin in den ops-Container, es bleibt nichts liegen.
4. Tests zuerst: Schalter, Probelauf ohne Verbindung, Wiederholung, falsche Rolle (42501 mit fester Meldung), Zwei-Tenant-Test für die Zonen-Meldung.
5. Hinweis auf der Zonen-Seite: zuerst im Prototyp `inhaber-lieferzonen`, Sirat sieht ihn; dann `GET /delivery-zones` um ein Merkmal je Zone erweitern (Straßen für diese PLZ vorhanden ja/nein, Abfrage unter `withTenant`, Zwei-Tenant-Test), `OwnerZones.tsx` zeigt den Hinweis.
6. Image-Prüfung (Erwartungsliste), `docs/entwicklung.md`, `docs/code-uebersicht.md`.

Keine neue Umgebungsvariable, keine Änderung an Compose, CI oder `deploy/`. `architect` nicht nötig: die Insert-Policy ist an `fluvo_migrator` gebunden, das passt auf Server und Pilot-Kopie.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-16 (Weg B mit Hinweis; `--tenant` freiwillig, Datei per stdin auf dem Server, Bau nach #183 und vor AP-170)
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: fehlende Exporte `safeParseStreetCsv`, `postalCodesWithoutZone`, Module des Befehls, Merkmal `has_streets` (Unit 10 rot, DB 8 rot, gegen Wegwerf-Datenbank)
- [x] 3 · Bauen — Tests grün (Unit 10158, DB 3645 in `pnpm check:throwaway`), keine Hook-Blockade offen; Hinweis in der App folgt nach Sirats Okay zum Prototyp
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `security-reviewer`, `tenant-isolation-guard` (zwei Runden), `react-reviewer`, `a11y-architect`, alle ohne Vorwissen; Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit 10187, DB 3648), `pnpm audit --prod` ohne Befund, keine Geheimnisse, kein Pilot-Name im Diff; Sicherheit durch `security-reviewer` ohne Blocker · `/verify` vor dem Commit 2026-11-17: `pnpm check:throwaway` grün (Unit 10187, DB 3648), `pnpm audit --prod` ohne Befund, Doku/Format/Spuren grün; Pflichtbereiche Mandantentrennung (Zwei-Tenant-Tests in Befehl, Kern und Route) und Idempotenz (Wiederholung „0 neu“) mit Tests; **Abweichung:** `pnpm test:coverage` im Arbeitsordner nicht messbar (braucht laufende Datenbank, Wegwerf-Werkzeug bietet es nicht an), nicht Teil von `pnpm check`
- [x] 6 · Vorführen und Sichern — Bildschirm gegen Prototyp `ohnestrassen` abgeglichen (hell/dunkel, 1024 und 375 px); dabei Hinweise auf Inhaber-Seiten auf volle Breite gestellt wie im Prototyp (`.page .notes`); Sirat hat die Vorführung bestätigt am 2026-11-17 (Probelauf, Einspielen, Wiederholung „0 neu“, Hinweis verschwindet, Vorschläge in der Annahme); Code-Übersicht nachgezogen

## Braucht von Sirat

- Die PLZ-Liste des Piloten (nur lokal, nicht ins Repo).

## Ergebnis

- Befehl `pnpm streets:import` (Probelauf, `--apply` alles-oder-nichts als Import-Rolle, `--tenant` meldet PLZ ohne Lieferzone, Datei oder stdin, höchstens 20 MB); Anleitung in `docs/entwicklung.md`.
- Lieferzonen-Antwort trägt `has_streets` je Zone; die Zonen-Seite zeigt je PLZ ohne Straßen einen Hinweis, auf der Karte „noch ohne Straßenvorschläge“.
- Nebenbei: Hinweis-Kästen auf allen Inhaber-Seiten volle Breite wie im Prototyp.
- Offen (eigene Kleinigkeiten, nicht in diesem Paket): Live-Region erst mit den Daten, lange Zonennamen ohne Umbruch in `.note`, Reihenfolge der übrigen Warnungen weicht vom Prototyp ab (schon vorher so).
- Noch nicht gemacht: echte Pilot-PLZ einspielen (braucht die PLZ-Liste, nur lokal).
