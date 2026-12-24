# AP-265 · Der Server prüft jede Antwort, bevor er sie schickt

- **Status:** in Arbeit
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-24
- **Herkunft:** Auftrag Sirat (Audit Dezember, Folge von AP-257)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23 (Verbesserungsprogramm des Audits)
- **Phase:** Sichern
- **Rang:** 2.954146 — Risiko: seit AP-257 verwerfen die Oberflächen fremde Felder still; dass nichts Fremdes hinausgeht, sichert allein der Server (ADR 0018)
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass der Server jede Antwort vor dem Senden gegen ihr strenges Schema prüft, damit ein versehentlich mitgeschicktes Feld weder die Restaurant-App noch die Betreiber-App erreicht.

Bisher prüfte der Server nur die großen Lese-Antworten; kleine Antworten und die Ergebnisse von Befehlen waren nur über den Typ abgesichert. Danach geht keine Antwort mit Inhalt mehr ungeprüft an eine der beiden Oberflächen.

**Vorführung:** Sirat sieht drei Testläufe: Ein Befehl, dessen Ergebnis ein fremdes Feld trägt, antwortet mit einem Fehler, speichert nichts und lässt sich danach genau einmal wiederholen; im Protokoll stehen Route und Feldpfad, kein Wert. Der Inventar-Test wird rot, sobald eine Route in keiner Liste steht oder eine Antwort ungeprüft sendet.

## Einordnung

- **Berührt:** [STACK] ADR 0025 Punkt 6 (Strenge an der HTTP-Grenze), Nachtrag 2026-12-24 berichtigt · Regel 8 (keine Personendaten in Logs und Fehlermeldungen) · Regel „eine Definition je Datenform“ · kein [FEST], kein [OFFEN]
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Drucker-Schnittstelle, Webhooks der Telefon-KI, Fehler-Körper mit festem Code, Migrationen, die Oberflächen selbst

## Abnahmekriterien

- [x] Liste aller Routen: geprüft, ohne Inhalt, bewusst ausgenommen mit Grund — geprüft (Inventar-Test, siehe Ergebnis)
- [x] Jede Antwort mit Inhalt an Restaurant-App und Betreiber-App läuft vor dem Senden durch ihr strenges Schema — geprüft (statische Suche im Inventar-Test, Typ-Prüfung)
- [x] Eine gescheiterte Prüfung macht aus einem gelungenen Befehl keinen irreführenden Fehler: je Befehl geklärt, mit Test belegt — geprüft (Datenbank-Test: nichts gespeichert, Wiederholung wirkt genau einmal)
- [x] Kein Feldwert gerät über die Fehlermeldung ins Protokoll, in den Meldeweg oder in die Antwort — geprüft (Unit-Test und Datenbank-Test mit Kontrollwerten)
- [x] Ein Test wird rot, wenn eine neue Route in keiner Liste steht oder eine ungeprüfte Antwort sendet — geprüft, Grenze siehe Ergebnis
- [ ] Sirat hat die Vorführung bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-testlauf`, `fluvo-core-domain`, `fluvo-multi-tenant` | Testläufe, Befehle und Idempotenz, Transaktionen |
| 2 | `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` | Prüfung ohne Vorwissen, nacheinander |

## Schritte

1. Routen auflisten und einordnen.
2. Tests zuerst: Prüf-Funktionen, Fehlerweg ohne Werte, Rückrollen und Wiederholung, Inventar.
3. Prüfung einbauen: Lese-Antworten über `checkReply`, Befehle über `commandInTenant` in ihrer Transaktion.
4. Fehlende strenge Schemas ergänzen.
5. Nachtrag in ADR 0025 berichtigen.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Audit-Programm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 14 (11 ohne Datenbank, 3 mit Datenbank: der Befehl antwortete mit Erfolg samt fremdem Feld)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `security-reviewer`, `tenant-isolation-guard` (ohne Vorwissen, nacheinander), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (965 Testdateien ohne Datenbank, 681 mit Datenbank); voller Ende-zu-Ende-Lauf nur in der CI
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Vorführung und Entscheidung über den Merge (angefragt 2026-12-24).

## Ergebnis

- **Entstanden:** `apps/api/src/http-result.ts` (`checkReply`, `checkOutcome`, `checkRejection`), `apps/api/src/command-in-tenant.ts` (`commandInTenant`), Protokoll-Ereignis `invalid_reply` in der Fehlerbehandlung; drei neue strenge Schemas in `packages/schemas` für Formen, die bisher keines hatten. Keine neue Abhängigkeit, keine Migration.
- **Routen (134 im Inventar):** 121 geprüft · 6 ohne Inhalt (Abmelden, Fehler-Meldeweg, Betreiber-Anmeldung und -Abmeldung, Zugriff einlösen und beenden) · 1 feste Antwort (Gesundheitsprüfung) · 3 Drucker (Maschinen-Schnittstelle mit eigenem Format) · 2 Webhooks der Telefon-KI (Format gibt der Anbieter vor, geprüft im Adapter) · 1 Ereignis-Strom der Live-Meldung (trägt keine Daten).
- **Befehle:** Die Prüfung läuft in der Transaktion des Befehls. Scheitert sie, ist nichts gespeichert, der Fehler stimmt, und die Wiederholung mit demselben Schlüssel wirkt genau einmal. Sendet ein Befehl ein Ergebnis mit Einzelheiten, für das kein Schema angegeben ist, übersetzt die Route nicht.
- **Prüfung erst nach dem Speichern** (der Befehl öffnet seine Transaktion selbst), je Befehl geklärt; keiner davon bestellt oder bucht:
  - Anmelden: Die Prüfung liegt vor dem Cookie. Scheitert sie, bleibt eine ungenutzte Sitzung zurück, die abläuft; die Wiederholung meldet neu an.
  - Gerät registrieren: Der Schlüssel der Anfrage verhindert ein zweites Gerät; den Code gibt es wie bisher nur einmal, das Gerät lässt sich widerrufen.
  - Einladung anlegen: Das Ergebnis wird vor dem Versand geprüft; danach kann nur noch die Angabe zum Versand scheitern. Kein Schlüssel: Eine Wiederholung legt eine weitere Einladung an.
  - Einladung einlösen: Eine Wiederholung meldet den Link als ungültig; der Inhaber braucht dann einen neuen Link.
  - Betreiber: Rechnungsdaten und Vertrag tragen die erwartete Fassung, eine Wiederholung meldet den Versionskonflikt; die Preisliste prüft in ihrer Transaktion.
- **Fehlermeldung:** fester Text; im Protokoll Route, Feldpfad und Art des Befunds. Ein Feldpfad trüge einen Wert nur, wenn ein Antwort-Schema eine Tabelle mit frei wählbaren Schlüsseln hätte; das hat heute keines.
- **Hinweise der Prüfer, nicht behoben:** Der Inventar-Test sieht nur Antworten über `send`; ein Handler, der seinen Körper zurückgibt, fiele nicht auf (heute nur die Gesundheitsprüfung). Großgeschriebene Konstanten gelten als fest.
- **Ungeprüft:** Fehler-Körper mit festem Code, die Maschinen-Schnittstellen oben, Vorleser und echte Geräte nicht berührt.
- **Offen:** Vorführung.
