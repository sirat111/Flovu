# AP-120 · Befehl `pnpm onboard`: ein Restaurant in einem Ablauf einrichten

- **Status:** in Arbeit
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-14
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11 (als AP-118)
- **Phase:** 6 · Vorführen und Sichern
- **Rang:** 2.282 — Notwendigkeit: ohne Befehl kann Sirat den Import nicht selbst ausführen; braucht AP-117 (PR #128) auf `main`
- **Epic:** AP-118
- **In Arbeit seit:** 2026-11-13 · **Fertig am:** —

## Ziel

> Als Betreiber will ich mit einem Befehl aus einem Kunden-Ordner prüfen und einrichten, damit ich Restaurant, Karte und Einladung nicht in getrennten Schritten zusammensuchen muss.

`pnpm onboard --dir <Kunden-Ordner>` liest die Stammdaten (Name, Zeitzone, Tagesgrenze) und die CSV-Dateien, zeigt ohne `--apply` nur die Fehlerliste, legt mit `--apply` das Restaurant an (`createTenant`), importiert die Karte (AP-119) und stellt erst mit `--invite` die Einladung aus. Läuft nur lokal, wie `pnpm tenant:create`.

**Vorführung:** Sirat richtet das Pilot-Restaurant in der Pilot-Kopie selbst ein: Probelauf, Einrichten, Blick in Inhaber-Bereich und Annahme, zuletzt die Einladung.

## Einordnung

- **Berührt:** ADR 0026 (Betreiber-Skript), Regel 6, Muster aus `apps/api/ops/run-create-tenant.ts` (nur lokaler Host, Testumgebung abweisen, Laufzeit-Umgebung vorab prüfen, Ausgang unklar melden). Voraussetzung: AP-117 auf `main`, AP-119.
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Lieferzonen, Öffnungszeiten, Straßen (AP-121); Server im Internet.

## Abnahmekriterien

- [x] Ohne `--apply` wird nie geschrieben; die Fehlerliste nennt Datei, Zeile, Spalte, Grund, nie Inhalte. — geprüft (Tests; ohne `--apply` keine Datenbankverbindung)
- [x] Mit `--apply` entstehen Restaurant und Karte; scheitert der Import, steht die Tenant-ID trotzdem auf dem Bildschirm, und der Befehl sagt, wie es weitergeht (nicht wiederholen, sonst zweites Restaurant). — geprüft (Tests, Datenbank-Test mit zwei Restaurants; weiter über `--tenant <id>`)
- [x] `--invite` stellt die Einladung erst nach erfolgreichem Import aus. — geprüft
- [x] Unbekannte oder doppelte Schalter, entfernter Host, Testumgebung werden abgelehnt. — geprüft
- [x] Anleitung in `docs/entwicklung.md`; selbst im eigenen Terminal ausführen, nicht über eine Agenten-Sitzung. — geschrieben; von Sirat noch nicht ausprobiert (Vorführung)
- [x] `pnpm check` grün. — geprüft 2026-11-14

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Ablauf, Wiederverwendung von `run-create-tenant.ts` |
| 2 | `tdd-guide` | Tests zuerst mit ersetzten Ports |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 4 | `doc-updater` | Anleitung |

## Schritte

Plan von `planner` (2026-11-13), ein Pull Request in Etappen:

1. Gemeinsames aus `tenant:create` herauslösen (lokaler Host, Testumgebung, Schritt „anlegen und Tenant-ID zeigen“); dessen Tests bleiben unverändert.
2. Stammdaten: `restaurant.csv` mit Kopfzeile `Name;Zeitzone;Tagesgrenze` und genau einer Datenzeile, gelesen wie die Kartendateien; reine Prüfung `planTenantImport` mit Meldungen im Raster Datei, Zeile, Spalte, Grund.
3. Schalter: `--dir`, `--apply`, `--invite` (nur mit `--apply`), `--tenant <id>` (Karte in ein schon angelegtes, leeres Restaurant nachholen).
4. Ordner lesen: nur die fünf bekannten Dateinamen, Größe vorab geprüft.
5. Ablauf mit Ports: prüfen → (nur `--apply`) Testumgebung, Laufzeit-Umgebung, Erreichbarkeit → anlegen, Tenant-ID sofort zeigen → Karte importieren → Einladung. Ohne `--apply` keine Datenbankverbindung.
6. Echte Ports, Skript `pnpm onboard`, Datenbank-Test mit zwei Restaurants.
7. Beispiel-`restaurant.csv` in der Vorlage, Anleitung in `docs/entwicklung.md`.

Nicht gebaut: Adresse und Telefon in `restaurant.csv`, Probelauf mit Rückrollen gegen ein bestehendes Restaurant, Import in eine gefüllte Karte.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-11-13
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: Module und Exporte fehlten (`tdd-guide`)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung (`pnpm check` grün)
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Vorführung in der Pilot-Kopie und Antworten auf die Fragen im Ergebnis.

## Ergebnis

Gebaut, Vorführung offen. `pnpm --silent onboard --dir <Ordner>` prüft `restaurant.csv` und die vier Kartendateien ohne Datenbank; `--apply` legt an und importiert, `--invite` lädt danach ein. Anleitung: `docs/entwicklung.md` Abschnitt 5.

- **Dazugekommen:** `--tenant <id>` holt die Karte in ein schon angelegtes, leeres Restaurant nach (Weg nach gescheitertem Import). Dabei muss `restaurant.csv` zum Restaurant passen (Name, Zeitzone), damit eine vertippte ID nichts in ein fremdes Restaurant lenkt.
- **Funde der Prüfer, behoben:** Lesefehler sah aus wie „Restaurant gibt es nicht“; Vorlage ohne BOM; Ordner-Leser folgte Verknüpfungen; pnpm zeigte den Ordnerpfad (darum `--silent`).
- **Nicht geprüft:** Lauf in der Pilot-Kopie; Verknüpfungs-Test läuft nur unter Linux (CI).

**Fragen an Sirat**

1. Probelauf ohne Datenbank: ADR 0057 Punkt 3 sieht einen Probelauf mit Rückrollen vor; für ein neues Restaurant geht das nicht. Reicht die Dateiprüfung, mit Nachtrag im ADR?
2. Einladung nach der Abnahme geht heute nur über `POST /invitations`. Soll `pnpm onboard --tenant <id> --invite` das können?
3. Adresse und Telefon des Restaurants als Spalten in `restaurant.csv`?
