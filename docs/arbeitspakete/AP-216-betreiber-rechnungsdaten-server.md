# AP-216 · Betreiber-Bereich S4a: Rechnungsdaten je Kunde auf dem Server

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-16
- **Phase:** —
- **Rang:** 5.6 — Risiko: der Betreiber schreibt erstmals selbst in eine Tabelle mit Restaurant-Kennung
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-16 · **Fertig am:** 2026-12-18

## Ziel

> Als Betreiber will ich die Rechnungsdaten jedes Kunden speichern und ändern, damit das Monatsblatt sie beim Abschluss übernehmen kann.

Nur der Server: Tabelle, Rechte, Lesen und Schreiben, zwei Wege, Protokoll. Überschreiben mit Protokoll, keine Fassungen; das Monatsblatt kopiert die Daten beim Abschluss (Konzept §3, ADR 0071 Nachtrag 2026-12-10).

**Vorführung:** `pnpm demo:betreiber:throwaway` im Terminal: Daten für Restaurant A speichern und ändern, B bleibt leer; gleichzeitige Änderung wird abgelehnt, unbekannter Kunde nicht gefunden; Protokollzeile mit Kunden-Kennung und Feldnamen, ohne Inhalte; Logzeilen ohne Inhalte.

## Einordnung

- **Berührt:** [FEST] Regel 6 (neu: Schreibrecht des Betreibers, gebunden an einen Kunden — braucht `architect` und Sirats Zustimmung), Regel 8 · [STACK] ADR 0069, ADR 0071, ADR 0066 · [OFFEN] Q98, Q112, Q114
- **Business Brain:** A31 `[Entschieden]`; Seite `DSGVO & Regulierung Deutschland — Tiefenrecherche`
- **Nicht Teil dieses Pakets:** Oberfläche (S4b), Löschen, Auskunft, Monatsblatt

## Abnahmekriterien

- [x] Nachtrag 2026-12-16 zu ADR 0069 und ADR 0071 gilt: Schreibrecht des Betreibers, Spalte für geänderte Feldnamen im Protokoll
- [x] Mit gesetztem Kunden A weist die Datenbank einen Schreibversuch auf B ab, und `tenants` und `orders` bleiben verschlossen; `fluvo_app` hat kein Recht
- [x] `fluvo_operator` darf lesen, anlegen und die Datenspalten ändern; Kennung und Anlagedatum ändern, löschen und leeren sind verboten
- [x] Der Rechte-Wächter erlaubt Betreiber-Schreiben nur für Tabellen auf einer Positivliste; die Gegenproben aus ADR 0069 Nachtrag 2026-12-16 Punkt 5 schlagen an; für das Verzeichnis ändert sich nichts
- [x] Genau ein Protokolleintrag `operator.billing_details_changed` je Änderung, mit Kunden-Kennung und nur den geänderten Feldnamen
- [x] Inhalte erscheinen nach Speichern, ungültiger Eingabe, Konflikt und Datenbankfehler weder im Log noch in der Antwort
- [x] GET schreibt nie; Ändern ohne gültige Herkunft 403, ohne Sitzung 401, ungültige Eingabe 400, veralteter Stand 409, Kennung im Auftrag anders als im Pfad 409, unbekannter Kunde 404
- [x] Schalter: Ohne ausdrückliche Einstellung gibt es die Wege nicht (404); Tests für an und aus
- [x] Datenwörterbuch nennt Klasse und Löschweg je Feld
- [x] `pnpm check:throwaway` grün am 2026-12-16, zusammen mit AP-214 (Migration 0067): 18.671 Unit-, 7.548 Datenbank-Tests

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` | Nachtrag ADR 0069 und 0071 |
| 2 | `tdd-guide`, Skills `fluvo-multi-tenant`, `fluvo-compliance` | Tests zuerst: Rechte, zwei Restaurants, Protokoll, Log |
| 3 | `database-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard`, `code-reviewer` | Prüfung ohne Vorwissen |
| 4 | `doc-updater` | Datenwörterbuch, Skill |

## Schritte

1. `architect`: Nachtrag, Sirat stimmt zu. Kein Code davor.
2. Rechte-Wächter erweitern (Positivliste für Betreiber-Schreiben, Gegenproben).
3. Datenbank: Migration 0067, Lesen und Schreiben mit Stand-Zähler, Protokoll-Spalte.
4. Server: zwei Wege im Bereich Rechnungsdaten hinter dem Schalter, Vorführ-Abschnitt, Doku.

Die 0066 gehört AP-214.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-16
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 349 Fälle (88 Unit, 261 Datenbank), weil Tabelle, Spalte und Funktion fehlten
- [x] 3 · Bauen — gezielte Läufe grün (36 Datenbank-Dateien, 262 Unit-Dateien), keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer` (auch die Korrekturen), `database-reviewer`, `tenant-isolation-guard` (dazu einzeln für `operator-isolation`), `security-reviewer`, `compliance-guard`, `type-design-analyzer`, Blocker: keine
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway` grün; Sicherheit ohne Blocker, `pnpm audit --prod` meldet eine mittlere Warnung (`semver` über Fastify, nicht aus diesem Paket); Pflicht-Tests vorhanden (zwei Kunden, Rechte, Protokoll, gleichzeitige Änderung), Gesamt-Abdeckung nicht gemessen
- [x] 6 · Vorführen und Sichern — Sirat hat das Paket am 2026-12-18 als fertig angesagt; die Vorführ-Schritte hat er nicht gesondert bestätigt. Doku nachgezogen

## Braucht von Sirat

Angefragt 2026-12-10, erneut 2026-12-16.

- Schreibrecht des Betreibers: zugestimmt 2026-12-10 („Ja, zustimmen“); der ADR-Nachtrag liegt in der Fassung vom 2026-12-16 vor
- Wege in der Produktion: entschieden 2026-12-16 — Schalter, aus bis Q112 und Q114 beantwortet sind
- Anschrift: entschieden 2026-12-16 — Straße mit Hausnummer, PLZ, Ort, Land
- Steuernummer und USt-ID: entschieden 2026-12-16 — zwei getrennte, freiwillige Felder
- Pflichtfelder: entschieden 2026-12-16 — nur der Firmenname
- Löschen und Auskunft (Anwalt, Q112, Q114): solange offen, keine echten Daten eintragen
- Planfreigabe und Code-Ansage: erteilt 2026-12-16
- Commit, Push und Pull Request: freigegeben 2026-12-16, sobald die wiederholte Prüfkette grün ist
- Vorführung: nicht gesondert bestätigt; Paket am 2026-12-18 von Sirat als fertig angesagt
- Zeile `FLOVU_OPERATOR_BILLING_DETAILS=` in `.env.example` ergänzen (leer = aus, sonst `on` oder `off`; auf dem Server in `app.env`, bleibt aus bis Q112 und Q114; Agenten fassen die Datei nicht an)

## Ergebnis

Abgeschlossen auf Sirats Ansage am 2026-12-18. Gemergt; die Wege bleiben in der Produktion hinter dem Schalter aus, bis Q112 und Q114 beantwortet sind. Offener Rest: die Zeile für den Schalter in `.env.example` (trägt Sirat ein). Sicherung mit Rechnungsdaten lässt sich zurückspielen (`pnpm check:restore` bestanden).

Bestehende Tests mit geänderter Erwartung; der Grund ist jeweils die geänderte Anforderung:

- `operator-isolation.db.test.ts`: Der Betreiber darf jetzt genau die Rechnungsdaten schreiben (ADR 0069, Nachtrag 2026-12-16). Der Auftrag verlangte „unverändert grün“; der alte Test verbot aber jedes Schreiben. Dass er Restaurant-Tabellen weder lesen noch schreiben kann, prüft er unverändert.
- `customer-access-audit.db.test.ts` (AP-222): Die erwartete Protokollzeile nennt die neue Spalte `changed_fields` mit `null`; der Vergleich der ganzen Zeile bleibt. Wird AP-222 später gemergt, bleiben beide Änderungen erhalten.
- `operator-customer-access-audit.db.test.ts` (AP-222): nur der Typ, gleiche Erwartung.
