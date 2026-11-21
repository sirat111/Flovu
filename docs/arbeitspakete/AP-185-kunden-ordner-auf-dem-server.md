# AP-185 · Kunden-Ordner auf dem Server einspielen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-20 · **Zuletzt geändert:** 2026-11-21
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-20
- **Phase:** Sichern
- **Rang:** 2.93975 — Notwendigkeit: ohne diesen Weg kommt keine Speisekarte auf den Produktions-Server
- **Epic:** AP-151
- **In Arbeit seit:** 2026-11-20 · **Fertig am:** 2026-11-21

## Ziel

> Als Betreiber will ich den Kunden-Ordner eines Restaurants von meinem Rechner aus auf dem Server einspielen, damit das Restaurant dort mit `pnpm onboard` entsteht, ohne Handeinträge in der Datenbank und ohne dass die Dateien auf dem Server liegen bleiben.

Heute liest `pnpm onboard` einen Ordner. Der Betreiber-Container auf dem Server ist schreibgeschützt und hat kein Laufwerk dafür. Für die Straßenliste gibt es schon einen Weg über die Standardeingabe.

**Vorführung:** Sirat spielt auf dem Testserver einen erfundenen Kunden-Ordner ein (Probelauf, dann `--apply --invite`), meldet sich mit der Einladung an und sieht die Karte. Auf dem Server liegt danach keine Datei des Ordners.

## Einordnung

- **Berührt:** [FEST] Regel 6 (Schreiben nur über `withTenant` als `fluvo_app`), Regel 8 (keine Inhalte in Protokollen) · [STACK] [ADR 0057](../decisions/0057-speisekarte-import.md) (Import, „nur lokal“), [ADR 0064](../decisions/0064-umbau-als-eigener-schritt.md) §7 (Betreiber-Container), [ADR 0059](../decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md) (kein Tunnel, Ordner wird hochgeladen und gelöscht), [ADR 0026](../decisions/0026-zugang-einrichten-einladung-und-kopplung.md) · [OFFEN] Q65 (Einladungs-Link geht von Hand raus)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Lieferzonen und Öffnungszeiten importieren ([AP-121](AP-121-lieferzonen-zeiten-strassen-import.md)); Produktions-Server aufsetzen ([AP-159](AP-159-produktions-start.md)); Import in eine gefüllte Karte

## Abnahmekriterien

- [x] Ein dokumentierter Befehl spielt den Kunden-Ordner vom Rechner des Betreibers in den Betreiber-Container ein; Probelauf, `--apply`, `--invite` und `--tenant` verhalten sich wie lokal
- [x] Auf dem Server bleibt keine Datei des Ordners zurück, auch nicht nach einem Abbruch
- [x] Größe, Anzahl und Namen der Dateien sind begrenzt; nur die fünf bekannten Dateinamen werden angenommen
- [x] Meldungen und Protokolle nennen keinen Zelleninhalt; der Einladungs-Link erscheint nur beim Betreiber und nicht im Protokoll des Servers
- [x] Der lokale Aufruf mit `--dir` bleibt unverändert
- [x] `docs/entwicklung.md` beschreibt den Weg; der Widerspruch „nur lokal“ in ADR 0057 ist per Nachtrag geklärt
- [x] `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Weg wählen (Standardeingabe oder eingehängter Ordner), Nachtrag zu ADR 0057/0064 |
| 2 | `planner` | Schritte in PR-Größe |
| 3 | `tdd-guide` + Skill `fluvo-multi-tenant` | Tests zuerst: Leser, Grenzen, Abbruch |
| 4 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard` | Prüfen ohne Vorwissen |
| 5 | `doc-updater`, `code-erklaerer` | Anleitung, Code-Übersicht |

## Schritte

Weg nach `architect` (2026-11-20): Der Ordner geht als ein Textstrom über die Standardeingabe in den Betreiber-Container und wird dort nur im Arbeitsspeicher gelesen. Kein Kopieren auf den Server, kein Entpacken, keine neue Abhängigkeit. Verworfen: Ordner per scp einhängen (Reste auf der Platte, uid-Problem), tar nach `/tmp` entpacken (Pfad-Tricks, Größenbomben).

1. **Protokoll des Betreiber-Containers aus.** Der Dienst `ops` schreibt nicht mehr ins Protokoll des Servers; seine Ausgabe geht nur an den Aufrufer. Schließt das heutige Leck (Einladungs-Link und Drucker-Schlüssel stehen 14 Tage im journald). Ändert `deploy/server/compose.yml`, `pnpm check:server`, `docs/entwicklung.md`. Zuerst auf dem Testserver belegen, dass die Ausgabe weiter ankommt.
2. **Packer und Leser.** `pnpm onboard:pack --dir <Ordner>` macht aus den fünf Dateien eine Textzeile (nur ASCII, damit sie die PowerShell-Leitung übersteht). `onboard --stdin` liest sie im Container: nur die fünf bekannten Namen, je Datei höchstens 2 MB, feste Obergrenze für den ganzen Strom, Abbruch bei Terminal-Eingabe. `--dir` und `--stdin` schließen sich aus; alles danach bleibt wie lokal.
3. **Anleitung und Nachträge.** `docs/entwicklung.md`: Ablauf in getrennten Schritten (Probelauf → `--apply` → `--tenant … --invite`), damit bei einem Verbindungsabbruch kein Link verloren geht. Nachträge zu ADR 0057 („nur lokal“) und ADR 0064 §5 (Protokoll).
4. **Vorführung auf dem Testserver** mit erfundenem Ordner, in Sirats eigenem Terminal.

Risiken: Ausgabe ohne Protokolltreiber unter `compose run -T` (Schritt 1 belegt es); PowerShell 5.1 verändert die Leitung trotz ASCII (dann schreibt die Anleitung PowerShell 7 vor); Verbindungsabbruch nach vollständigem Strom.

## Arbeitszyklus

- [x] 1 · Planen — Weg von `architect`, Schritte von Jarvis, **Sirat hat freigegeben** am 2026-11-20
- [x] 2 · Testen zuerst — 278 neue Fälle rot (Gerüste werfen, Schalter `--stdin` und Prüfregel fehlen), übrige 12416 grün
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen; neues Skript in die Liste der startbaren Programme eingetragen
- [x] 4 · Prüfen — `code-reviewer` (drei Durchgänge), `security-reviewer`, `silent-failure-hunter`, `tenant-isolation-guard`, `database-reviewer`, `compliance-guard`, alle ohne Vorwissen; ein Blocker (Absturz bei übergroßem Einzelwert) behoben, Blocker: keine mehr
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (Unit 12729, DB 4741), `pnpm check:server-stack` bestanden, `pnpm audit --prod` ohne Befund, keine Geheimnisse und kein Pilot-Name im Diff; Probelauf über Windows PowerShell 5.1 in einen Container ohne Protokoll gelungen
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung auf dem Testserver bestätigt am 2026-11-21; Übergabe geschrieben

## Braucht von Sirat

- ~~Freigabe des Plans~~ — erteilt 2026-11-20. Entschieden 2026-11-20: `onboard` lehnt gleichnamige Restaurants ab.
- ~~Ansage für Commit, Push, PR und Vorführung~~ — erledigt 2026-11-21.
- Offen: ob auch `pnpm tenant:create` gleichnamige Restaurants ablehnen soll (angefragt 2026-11-20).
- Q98 an den Anwalt weiterleiten.

## Ergebnis

Entstanden: `pnpm onboard:pack`, `onboard --stdin`, Namensprüfung vor dem Anlegen, Betreiber-Container ohne Protokoll samt Prüfregel, Anleitung in `docs/entwicklung.md`, Nachträge zu ADR 0057, 0059, 0064, 0066, 0026, Frage Q98.

Vorgeführt am 2026-11-21 auf dem Testserver mit dem erfundenen Vorlage-Ordner, über Windows PowerShell 5.1: Probelauf, Einrichten, Ablehnung beim zweiten Einrichten, Einladung eingelöst, Karte sichtbar, kein Link im Protokoll des Servers.

Offene Reste:
- Zwischen Nachsehen und Anlegen bleibt eine Lücke bei zwei gleichzeitigen Läufen.
- Beim Ausliefern für die Vorführung verlor der Türsteher seine feste Adresse: [AP-186](AP-186-auslieferung-netz-aenderung.md).
- Folge-Pakete: neuer Einladungs-Link in der Produktion; Spur der Betreiber-Befehle (Q98); Lese-Schalter `app.retention_scan` für die Laufzeit-Rolle enger fassen.
