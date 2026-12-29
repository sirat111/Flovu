# AP-267 · Meldungen nennen die richtige Ursache

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat (Audit Dezember)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95418 — Nutzen: Bei gestörtem Server sucht niemand mehr am WLAN, weil die Meldung „ohne Verbindung“ sagt
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-29

## Ziel

> Als Inhaber will ich, dass eine Meldung die wirkliche Ursache nennt, damit ich weiß, ob ich selbst etwas tun kann.

Ist der Server gestört, steht das im Satz; „ohne Verbindung“ steht nur da, wenn wirklich keine Verbindung da ist. Dazu drei kleine Textfehler aus dem Audit.

**Vorführung** (nur bei Code): `pnpm demo`, Server anhalten, im Inhaber-Bereich „Öffnungszeiten“ und in der Annahme „Neue Bestellung“ öffnen: Überschrift und Satz nennen beide den Server. Danach das WLAN trennen: beide nennen die Verbindung.

## Einordnung

- **Berührt:** [STACK] ADR 0013 und ADR 0045 (Ausfall heißt Papier), ADR 0066 (Löschweg, Löschfristen). Keine Entscheidung geändert.
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** der Wortlaut der Frage an den Gast (ADR 0074), neue Wege für Auskunft oder Druck, Server, Schemas.

## Abnahmekriterien

- [x] Inhaber-Bereich: Lädt eine Seite bei gestörtem Server nicht, nennt der Satz den Server; ohne Verbindung nennt er die Verbindung (Karte, Angebote, Kombis, Beläge, Lieferzonen, Öffnungszeiten, Mitarbeiter, Protokoll, Bestellung, Übersicht, Tagesabschluss, KI, Kundendaten) — geprüft, je Seite beide Fälle.
- [x] Annahme und Änderungs-Seite: Karte, Zonenliste, Liefergebiet, Straßenvorschläge, Preis, Summe, Betrag von Hand, Artikelsuche, Nachdruck und Rückruf-Zettel nennen bei gestörtem Server den Server — geprüft; das Liefergebiet nur über die gemeinsame Textfunktion.
- [x] Sichtbar heißt es überall „die PIN“ — geprüft (Anmelden, Einrichten, Bereichswahl, Mitarbeiter).
- [x] Der Hinweis „Vorläufig, Angabe des Anwalts“ steht nicht mehr bei den Löschfristen; ADR 0066, FA-02 und Q10 verlangen ihn nicht — geprüft.
- [x] Nach „Alles löschen“ zu einer Rufnummer sagt die Meldung, dass Bestellungen ohne Rufnummer nicht dabei sind — geprüft.
- [x] Rollen und Live-Regionen der Hinweise sind unverändert — geprüft (`a11y-architect`).
- [x] Im Browser angesehen — geprüft am 2026-12-28; am Tablet nicht geprüft.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility` | Regeln für Ausfall, Bausteine, Live-Regionen |
| 2 | `react-reviewer`, `code-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |

## Schritte

1. Tests je Seite für beide Ursachen.
2. Gemeinsame Textfunktionen und ein gemeinsamer Hinweis statt eigener Fassungen je Seite.
3. Die drei Textfehler.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Audit-Programm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 46 Fälle in 21 Dateien, dazu 1 nach der Prüfung
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `react-reviewer`, `code-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün: 969 Testdateien (22.367 Tests) und 680 Datenbank-Testdateien (8.552 Tests)
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne eigene Vorführung abgeschlossen; Jarvis hat sie am 2026-12-28 im Browser durchgespielt; nicht geprüft: echtes Tablet

## Braucht von Sirat

Nichts.

## Ergebnis

- **Entstanden:** `apps/web-staff/src/connectivity/outage-cause.tsx` (ein Satz je Ursache, als Funktionen) und `apps/web-staff/src/owner/LoadOutageNote.tsx` (ein Hinweis statt acht gleicher).
- **Funde der Prüfer, behoben:** Hinweis der Änderungs-Seite und Sperrgrund am Rückruf-Zettel nannten bei gestörtem Server weiter die Verbindung.
- **Wortlaut:** Anmeldung und Einrichtung sagten schon „die PIN“; die Seite „Mitarbeiter“ mit ihrem PIN-Blatt ist angeglichen.
- **Offen:** Die Ansage „Verbindung wieder da“ der Hülle fällt auch nach einer Störung des Servers; die Seite beim gescheiterten Laden des Inhaber-Bereichs nennt keine Ursache; der Hinweis der Beläge im Kombi-Blatt ist keine Live-Region (bestand vorher); der Prototyp `inhaber-kundendaten` zeigt den gestrichenen Hinweis noch. Der volle Browser-Lauf läuft erst in der CI.
