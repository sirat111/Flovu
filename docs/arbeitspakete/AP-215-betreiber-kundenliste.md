# AP-215 · Betreiber-Bereich S3c: Kundenliste und Kopf der Kundenseite

- **Status:** in Arbeit
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-10
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-10 für Schritt 1 (Schema und Server); Schritt 2 steht aus
- **Phase:** Testen zuerst
- **Rang:** 5.59 — Notwendigkeit: Vertrag (S3d) und Rechnungsdaten-Block (S4b) hängen sich an die Kundenseite
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-10 · **Fertig am:** —

## Ziel

> Als Betreiber will ich alle Restaurants als Kundenliste sehen und je Kunde eine Seite öffnen, damit Vertrag und Rechnungsdaten dort später einen festen Platz haben.

Liest nur das Verzeichnis der Restaurants aus AP-212. Keine Datenbank-Änderung.

**Vorführung:** `pnpm serve:betreiber:throwaway`, anmelden. Sirat sieht beide Test-Restaurants, einen Eintrag mit geleertem Namen und einen unvollständigen. Ein Klick öffnet die Kundenseite mit Kopf; Neuladen und Zurück funktionieren.

## Einordnung

- **Berührt:** [FEST] Regel 6, Regel 8 · [STACK] ADR 0069 (Verzeichnis), ADR 0071, ADR 0032 · [OFFEN] Q98 (Name gilt vorsichtshalber als Personendatum)
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Status, Marge, Suche, Vertrag, Rechnungsdaten, Übersicht, Migration, Seitenleiste (AP-213)

## Abnahmekriterien

- [ ] Wege ohne Sitzung antworten 401; unbekannte oder ungültige Kennung ergibt 404 ohne Name und ohne Eingabe in der Antwort
- [ ] Zwei-Restaurant-Test gegen echtes PostgreSQL mit `fluvo_operator`: beide erscheinen, die Seite von A zeigt nie den Namen von B
- [ ] Geleerter Name und unvollständiger Eintrag sind sichtbar, ohne Fehler-Optik
- [ ] Der Name steht nie im Log, in der Adresse oder im Titel des Browser-Fensters
- [ ] Die Kundenseite hat eine Blockliste, in die sich spätere Scheiben mit je einer Zeile einhängen
- [ ] Kein Browser-Speicher; die App importiert nur den schmalen Unter-Export der Schemas
- [ ] Browser-Test: Liste, Kundenseite, Neuladen, Zurück; axe hell und dunkel ohne Befund
- [ ] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `tdd-guide`, Skills `fluvo-multi-tenant`, `fluvo-design-system`, `fluvo-accessibility` | Tests zuerst, Bausteine |
| 2 | `code-reviewer`, `tenant-isolation-guard`, `security-reviewer`, `compliance-guard` | Server |
| 3 | `react-reviewer`, `a11y-architect` | Oberfläche |
| 4 | `e2e-runner` | Browser-Test |

## Schritte

1. Schema und Server: zwei lesende Wege im Bereich Kunden, Tests mit zwei Restaurants.
2. Oberfläche: Liste, Kundenseite, Kopf, Blockliste in der Bereichsdatei aus AP-213.
3. Browser-Test, Vorführung.

Vor der Vorführung prüfen, ob die Testdaten Zeilen im Verzeichnis anlegen.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-10 (Schritt 1)
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Angefragt 2026-12-10. Ohne Antwort wird nach der Empfehlung gebaut.

- Design-System: entschieden 2026-12-10 — Baustein `Table` ergänzt (Repo und „flovu Fokus“); schmal braucht die Tabelle ausdrückliche Rollen im HTML; offen: Prüfung in Safari mit VoiceOver
- Spalten und Reihenfolge? Empfehlung: Name und „Kunde seit“, nach Name sortiert, unvollständige Einträge am Ende
- „Kunde seit“: Anlagedatum oder Vertragsbeginn? Empfehlung: jetzt das Anlagedatum, mit S3d der Vertragsbeginn
- Status und Marge im Kopf? Empfehlung: weglassen, bis es Vertrag und Abrechnung gibt
- Suche? Empfehlung: nicht in dieser Scheibe
- Zeitzone der Datumsanzeige? Empfehlung: Europe/Berlin
- Planfreigabe und Code-Ansage

## Ergebnis

Offen.
