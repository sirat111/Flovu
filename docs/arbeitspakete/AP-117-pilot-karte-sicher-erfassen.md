# AP-117 · Pilot-Karte sicher erfassen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11
- **Phase:** Sichern
- **Rang:** 2.27 — Notwendigkeit: ohne eigene Datenbank und ohne Weg zum echten Restaurant geht jede eingetippte Karte bei der nächsten Prüfung verloren
- **Epic:** —
- **In Arbeit seit:** 2026-11-11 · **Fertig am:** 2026-12-08

## Ziel

> Als Sirat will ich die Speisekarte des Piloten einmal in fluvo eintragen und sicher aufbewahren, damit sie für Vorführung, Testanrufe und Pilotbetrieb bereitsteht und keine Prüfung sie löscht.

Heute gibt es nur eine lokale Datenbank (`fluvo`). `pnpm check`, `pnpm demo`, `pnpm seed` und die Ende-zu-Ende-Tests setzen sie zurück (Q33). Ein Restaurant entsteht nur über `pnpm seed`, und das ist das erfundene Testrestaurant. Danach gibt es eine getrennte Pilot-Datenbank mit Sicherung, ein leeres echtes Restaurant und eine Erfassungsliste der Karte.

**Vorführung:** Sirat legt in der Pilot-Kopie das Restaurant an, löst die Inhaber-Einladung ein, legt eine Kategorie und ein Gericht an und lässt im Hauptordner `pnpm check` laufen. Das Gericht ist danach noch da. Zum Schluss spielt er eine Sicherung in eine leere Datenbank zurück und sieht dasselbe Gericht.

## Einordnung

- **Berührt:** [OFFEN] Q33 (eigene Test-DB, Lösch-Schutz) · Q30 (Lebenszyklus des Restaurants, nur als Platzhalter) · Q65 (Einladung ohne Mail-Versand) · Q17 (Allergene und Steuersatz in Eigenpflege). ADR 0026 (Betreiber-Schlüssel nur für Einladungen, wird um „Restaurant anlegen“ erweitert → `architect`). Regel 6 (Mandantentrennung), `security.md` (keine Geheimnisse, keine Daten des Piloten im Repo).
- **Business Brain:** keine Annahme direkt berührt. Die Karte des Piloten ist vertraulich: kein Name, keine Preise im Repo, in Testdaten oder in Commit-Texten.
- **Nicht Teil dieses Pakets:** Server im Internet und Umzug dorthin, Mail-Versand der Einladung (Q65), Import der Karte aus einer Datei (Bauschritt 7), das Eintippen der ganzen Karte (macht Sirat, zugleich Vorführung der Inhaber-Kette AP-099 bis AP-114), Umbenennen der Entwicklungs-DB in `fluvo_test` (Q33, eigene Entscheidung).

## Abnahmekriterien

- [ ] Im lokalen Docker gibt es einen eigenen Pilot-Container mit eigenem Volume und eigenen Passwörtern, darin `fluvo_pilot` mit allen Migrationen. Die App läuft dort als `fluvo_app`, RLS greift. `pnpm db:reset` im Hauptordner erreicht ihn nicht. — geprüft: `pnpm db:reset` verweigert (`db-guard.test.mjs`); nicht festgehalten: dass der Container bei Sirat steht; das kann nur Sirat
- [x] `pnpm seed`, `pnpm demo`, das Setup von `pnpm test:db`, die Ende-zu-Ende-Tests und `pnpm db:reset` brechen auf einer Pilot-Datenbank ab und löschen nichts. `resetDatabase` prüft selbst die verbundene Datenbank. Tests belegen das. — `assert-local-db.test.ts`, `reset-database-guard.test.ts`, `db-guard.test.mjs`; dass alle Befehle den Schutz nutzen, ist am Code geprüft
- [ ] Eine getrennte Pilot-Kopie des Repos startet die App gegen `fluvo_pilot`, mit eigener `.env` (legt Sirat an) und eigenem Port. Prüfungen im Hauptordner und in den Bau-Kopien berühren sie nicht. — Anleitung steht in `docs/entwicklung.md`; ob die Kopie je lief, ist nicht festgehalten; das kann nur Sirat
- [x] Ein Betreiber-Skript (`pnpm tenant:create`, läuft als `fluvo_migrator` unter RLS, ADR 0026 Teilentscheidung 6-A) legt ein leeres Restaurant mit leerer Speisekarte an (Name, Zeitzone, Geschäftstagsgrenze), ohne Testdaten. Keine neue Route, kein neues Recht für `fluvo_app`. Ein Zwei-Tenant-Test belegt die Trennung. — `create-tenant.db.test.ts`
- [x] Danach lässt sich die Inhaber-Einladung für dieses Restaurant ausstellen und einlösen. Der Inhaber sieht eine leere Speisekarte. — `fresh-tenant-onboarding.db.test.ts`
- [ ] Ein Befehl schreibt eine Sicherung der Pilot-Datenbank in einen Ordner außerhalb des Repos. Das Zurückspielen in eine leere Datenbank ist einmal ausprobiert. — Befehl gebaut und mit Ersatz-Docker geprüft; ein echtes Zurückspielen ist nicht festgehalten; das kann nur Sirat
- [ ] Die Erfassungsliste der Karte liegt nur lokal außerhalb des Repos. Eine Suche im Repo findet weder Namen noch Preise des Piloten. — geprüft 2026-12-30: keine Liste im Repo, Name und Ort des Piloten ohne Treffer; nicht geprüft: Preise; das kann nur Sirat
- [x] `pnpm check` grün. — siehe Phase 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | in zwei Scheiben zerlegen: Pilot-DB mit Sicherung, Restaurant anlegen |
| 2 | `architect` | Betreiber-Weg „Restaurant anlegen“ (Erweiterung ADR 0026, Q30), weil ein neuer Eingang mit Sonderrecht entsteht |
| 3 | `tdd-guide` + Skill `fluvo-multi-tenant` | Lösch-Schutz, Restaurant anlegen und Zwei-Tenant-Test zuerst als rote Tests |
| 4 | `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `security-reviewer` | Prüfung ohne Vorwissen: Rollen und Rechte der neuen DB, Betreiber-Schlüssel, Sicherungsdatei |
| 5 | Jarvis | Erfassungsliste aus Foto oder PDF der Karte, lokal und außerhalb des Repos |
| 6 | `doc-updater`, `code-erklaerer` | `docs/entwicklung.md` (Pilot-Kopie, Sicherung), Q33 nachziehen, Code-Übersicht |

## Schritte

Plan von `planner` und `architect` (2026-11-11), beide unabhängig zum selben Ergebnis gekommen.

**Scheibe A — Pilot-Datenbank und Sicherung**

1. **A1 Lösch-Schutz und Pilot-Container:** Lösch-Schutz lehnt jeden Namen mit `pilot` ab, auch mit `_test` am Ende. `resetDatabase` prüft selbst `current_database()` vor dem ersten `drop`. `pnpm db:reset` läuft über einen Wächter. Pilot-Kopie als eigener Klon mit `COMPOSE_PROJECT_NAME=fluvo-pilot`, eigenem Volume, Port 5433 (Datenbank) und 4300 (App). Das unveränderte Init-Skript legt Rollen und Rechte an. Anleitung in `docs/entwicklung.md`.
2. **A2 Sichern und Zurückspielen:** `pnpm db:backup` per `pg_dump` als `postgres` im Container, als Node-Skript ohne neue Abhängigkeit. Zielordner `FLUVO_BACKUP_DIR` liegt außerhalb des Repos und wird nie überschrieben. Zurückspielen nur in eine neue Datenbank, mit Prüfung der Rechte und von RLS. Die laufende Datenbank wird nie überschrieben.

**Scheibe B — Leeres Restaurant**

3. **B1 `createTenant`** in `@fluvo/db/maintenance` plus CLI `apps/api/ops/create-tenant.ts`: legt eine Zeile in `tenants` und eine in `menus` an, sonst nichts. Eingabe per Zod-Schema, Zwei-Tenant-Test. Mit `--invite` stellt es gleich die erste Inhaber-Einladung aus und zeigt den Link einmal. Kurzer Nachtrag zu ADR 0026.
4. **B2 Durchstich:** Ein Test belegt den Weg neues Restaurant → Einladung → Anmeldung → leere Karte → Kategorie und Gericht anlegen. Ein fremdes Restaurant bleibt unerreichbar.

**Ohne Code**

5. Erfassungsliste aus der Karte, nur lokal (Kategorien, Gerichte mit Nummer, Größen und Preise, Extras, Zutaten für „ohne“, Pflicht-Auswahl, Allergene, Steuersatz, Lieferzonen, Öffnungszeiten, Straßenliste der Pilot-PLZ als eigener späterer Schritt).
6. Vorführung mit Sirat, danach trägt er die Karte ein.

Bewusst offen: Q30 (keine Status-Spalte), E-Mail des Inhabers wird nicht gespeichert (Link geht von Hand raus, Q65), kein Ereignis `tenant.created`.

## Arbeitszyklus

- [x] 1 · Planen — Plan von `planner` und `architect`, **Sirat hat freigegeben** am 2026-11-11 (mit Jarvis' Empfehlungen: eigener Container, Betreiber-Skript mit `--invite`, Ports 5433/4300, keine E-Mail, Q30 offen, Reihenfolge-Test mit Platzhalter erlaubt)
- [x] 2 · Testen zuerst — je Scheibe zuerst rot (fehlende Module/Funktionen, Pilot-Name durchgelassen, Reihenfolge-Test ohne `current_database()`)
- [x] 3 · Bauen — Scheibe A (Lösch-Schutz, Wächter, Pilot-Container, Sichern/Zurückspielen) und B (`pnpm tenant:create`) grün; Hook-Sperre für `drop database` nicht umgangen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `database-reviewer` ohne Vorwissen, je Scheibe zwei bis drei Runden; Blocker: keine mehr
- [x] 5 · Verifizieren — `/verify` (Sicherheit, Datenschutz, Mandantentrennung) fand drei Datenverlust-Wege → Phase 3, behoben; dazu `tenant.created` und Hook-Sperre (Sirat 2026-11-11), Nachprüfung ohne Blocker. `pnpm check` grün (Unit 7608, DB 2996), `pnpm audit --prod` ohne Befund, keine Geheimnisse, kein Pilot-Name im Diff; Abdeckung nur Unit-Projekt (Q34)
- [x] 6 · Vorführen und Sichern — Sirat hat am 2026-12-08 bestätigt, dass das Paket fertig ist

## Braucht von Sirat

- ~~Code-Ansage für dieses Paket~~ — erteilt 2026-11-11.
- `.env` für die Pilot-Kopie anlegen. Die Namen liefert die Anleitung, Agenten fassen `.env` nicht an (angefragt 2026-11-11).
- Ort der Sicherung: Ordner auf dem Rechner oder zusätzlich eine Cloud. Eine Cloud wäre ein neuer Dienstleister, der Daten verarbeitet (angefragt 2026-11-11).
- Foto oder PDF der Karte, dazu Lieferzonen und Öffnungszeiten vom Piloten (angefragt 2026-11-11).
- Steuersatz je Gericht von der Steuerberaterin gegenlesen lassen. Allergene und Zusatzstoffe vom Piloten bestätigen lassen (Q17).

## Ergebnis

Fertig, von Sirat bestätigt am 2026-12-08. Entstanden: Lösch-Schutz und Wächter (`tools/db-guard`), Sichern und Prüf-Rückspielen (`tools/pilot-db`), `pnpm tenant:create` mit Ereignis `tenant.created`, Hook-Sperre für Agenten (`.claude/hooks`), Anleitung `docs/entwicklung.md` §9, Nachtrag ADR 0026, Q87 und Ergänzungen in Q10/Q45.

Offene Reste:
- Der echte `DROP DATABASE` der Prüf-Kopie lief nur mit Ersatz-Docker (Hook-Sperre); er läuft erstmals in der Vorführung.
- Die Hook-Sperre schützt vor Versehen, nicht vor Absicht (Verschleierung, eigene Skripte, Pilot-Ordner ohne „fluvo-pilot“ im Namen).
- Die Sperre der Tagesgrenze 02:xx gilt nur für MEZ/MESZ; andere Zonen haben andere Umstellungsstunden.
- `.env.example` braucht noch `COMPOSE_PROJECT_NAME` und `FLUVO_BACKUP_DIR`; die Datei pflegt Sirat.
- Kleinigkeiten aus der letzten Prüfung: `occurred_at` von `tenant.created` kommt von der Datenbank-Uhr, ein Test, dass `tenant.created` nie im Inhaber-Protokoll erscheint, fehlt, und der Skill `fluvo-core-domain` nennt den Typ noch nicht.
