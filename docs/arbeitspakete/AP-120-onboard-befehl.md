# AP-120 · Befehl `pnpm onboard`: ein Restaurant in einem Ablauf einrichten

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-11 · **Zuletzt geändert:** 2026-11-11
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-11 (als AP-118)
- **Phase:** —
- **Rang:** 2.282 — Notwendigkeit: ohne Befehl kann Sirat den Import nicht selbst ausführen; braucht AP-117 (PR #128) auf `main`
- **Epic:** AP-118
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich mit einem Befehl aus einem Kunden-Ordner prüfen und einrichten, damit ich Restaurant, Karte und Einladung nicht in getrennten Schritten zusammensuchen muss.

`pnpm onboard --dir <Kunden-Ordner>` liest die Stammdaten (Name, Zeitzone, Tagesgrenze) und die CSV-Dateien, zeigt ohne `--apply` nur die Fehlerliste, legt mit `--apply` das Restaurant an (`createTenant`), importiert die Karte (AP-119) und stellt erst mit `--invite` die Einladung aus. Läuft nur lokal, wie `pnpm tenant:create`.

**Vorführung:** Sirat richtet das Pilot-Restaurant in der Pilot-Kopie selbst ein: Probelauf, Einrichten, Blick in Inhaber-Bereich und Annahme, zuletzt die Einladung.

## Einordnung

- **Berührt:** ADR 0026 (Betreiber-Skript), Regel 6, Muster aus `apps/api/ops/run-create-tenant.ts` (nur lokaler Host, Testumgebung abweisen, Laufzeit-Umgebung vorab prüfen, Ausgang unklar melden). Voraussetzung: AP-117 auf `main`, AP-119.
- **Business Brain:** keine Annahme berührt.
- **Nicht Teil:** Lieferzonen, Öffnungszeiten, Straßen (AP-121); Server im Internet.

## Abnahmekriterien

- [ ] Ohne `--apply` wird nie geschrieben; die Fehlerliste nennt Datei, Zeile, Spalte, Grund, nie Inhalte.
- [ ] Mit `--apply` entstehen Restaurant und Karte; scheitert der Import, steht die Tenant-ID trotzdem auf dem Bildschirm, und der Befehl sagt, wie es weitergeht (nicht wiederholen, sonst zweites Restaurant).
- [ ] `--invite` stellt die Einladung erst nach erfolgreichem Import aus.
- [ ] Unbekannte oder doppelte Schalter, entfernter Host, Testumgebung werden abgelehnt.
- [ ] Anleitung in `docs/entwicklung.md`; selbst im eigenen Terminal ausführen, nicht über eine Agenten-Sitzung.
- [ ] `pnpm check` grün.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Ablauf, Wiederverwendung von `run-create-tenant.ts` |
| 2 | `tdd-guide` | Tests zuerst mit ersetzten Ports |
| 3 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen |
| 4 | `doc-updater` | Anleitung |

## Schritte

1. Stammdaten-Datei im Kunden-Ordner festlegen (z. B. `restaurant.csv` mit Name, Zeitzone, Tagesgrenze).
2. Ablauf mit Ports nach dem Muster von `run-create-tenant.ts`.
3. Anleitung und Vorführung.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Merge von PR #128 (AP-117).

## Ergebnis

—
