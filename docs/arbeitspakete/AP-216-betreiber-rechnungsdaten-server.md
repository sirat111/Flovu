# AP-216 · Betreiber-Bereich S4a: Rechnungsdaten je Kunde auf dem Server

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** Planen
- **Rang:** 5.6 — Risiko: der Betreiber schreibt erstmals selbst in eine Tabelle mit Restaurant-Kennung
- **Epic:** AP-205
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich die Rechnungsdaten jedes Kunden speichern und ändern, damit das Monatsblatt sie beim Abschluss übernehmen kann.

Nur der Server: Tabelle, Rechte, Lesen und Schreiben, zwei Wege, Protokoll. Überschreiben mit Protokoll, keine Fassungen; das Monatsblatt kopiert die Daten beim Abschluss (Konzept §3, ADR 0071 Nachtrag 2026-12-10).

**Vorführung:** `pnpm demo:betreiber:throwaway` im Terminal: Daten für Restaurant A speichern und ändern, B bleibt leer; gleichzeitige Änderung wird abgelehnt, unbekannter Kunde nicht gefunden; Protokollzeile mit Kunden-Kennung und Feldnamen, ohne Inhalte; Logzeilen ohne Inhalte.

## Einordnung

- **Berührt:** [FEST] Regel 6 (neu: Schreibrecht des Betreibers, gebunden an einen Kunden — braucht `architect` und Sirats Zustimmung), Regel 8 · [STACK] ADR 0069, ADR 0071, ADR 0066 · [OFFEN] Q98, Q112, Q114
- **Business Brain:** A31 `[Entschieden]`; Seite `DSGVO & Regulierung Deutschland — Tiefenrecherche`
- **Nicht Teil dieses Pakets:** Oberfläche (S4b), Löschen, Auskunft, Monatsblatt

## Abnahmekriterien

- [ ] Nachtrag zu ADR 0069 und ADR 0071 liegt vor und Sirat hat zugestimmt: Schreibrecht des Betreibers, Spalte für geänderte Feldnamen im Protokoll
- [ ] Mit gesetztem Kunden A weist die Datenbank einen Schreibversuch auf B ab; `fluvo_app` hat kein Recht
- [ ] `fluvo_operator` darf lesen, anlegen und die Datenspalten ändern; Kennung und Anlagedatum ändern, löschen und leeren sind verboten
- [ ] Der Rechte-Wächter erlaubt Betreiber-Schreiben nur für Tabellen auf einer Positivliste; je eine Gegenprobe für eine ungebundene und eine nicht gelistete Schreib-Regel; für das Verzeichnis ändert sich nichts
- [ ] Genau ein Protokolleintrag `operator.billing_details_changed` je Änderung, mit Kunden-Kennung und nur den geänderten Feldnamen
- [ ] Inhalte erscheinen nach Speichern, ungültiger Eingabe, Konflikt und Datenbankfehler weder im Log noch in der Antwort
- [ ] GET schreibt nie; Ändern ohne gültige Herkunft 403, ohne Sitzung 401, ungültige Eingabe 400, veralteter Stand 409, unbekannter Kunde 404
- [ ] Datenwörterbuch nennt Klasse und Löschweg je Feld
- [ ] `pnpm check:throwaway` grün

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
3. Datenbank: Migration 0062 (Nummer beim Bau gegen `main` prüfen), Lesen und Schreiben mit Stand-Zähler, Protokoll-Spalte.
4. Server: zwei Wege im Bereich Rechnungsdaten, Vorführ-Abschnitt, Doku.

Migration 0062 wird nach 0061 (AP-214) gemergt.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-10.

- Zustimmung zum Schreibrecht des Betreibers, nach Vorlage durch `architect`; blockiert alles
- Aufbau der Anschrift? Empfehlung: Straße mit Hausnummer, PLZ, Ort, Land
- Steuernummer und USt-ID (Steuerberaterin)? Empfehlung: zwei getrennte, freiwillige Felder
- Pflichtfelder? Empfehlung: nur der Firmenname
- Löschen und Auskunft (Anwalt, Q112, Q114): solange offen, keine echten Daten eintragen
- Planfreigabe und Code-Ansage

## Ergebnis

Offen.
