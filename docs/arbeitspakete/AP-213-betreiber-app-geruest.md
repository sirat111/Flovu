# AP-213 · Betreiber-Bereich S3-0: Gerüst der Betreiber-App

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-10 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Vorschlag Jarvis
- **Roadmap-Schritt:** 7
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-10
- **Phase:** Sichern
- **Rang:** 5.57 — Notwendigkeit: ohne das Gerüst stoßen Preisliste und Kundenliste in denselben Dateien zusammen
- **Epic:** AP-205
- **In Arbeit seit:** 2026-12-10 · **Fertig am:** 2026-12-10

## Ziel

> Als Betreiber will ich nach der Anmeldung eine Seitenleiste und eigene Adressen je Seite, damit jeder Bereich seinen festen Platz hat.

Kleiner Vorab-Schritt: Seitenleiste, Wechsel zwischen Seiten und ein leerer Platz je Bereich, in der App und auf dem Server. Danach ändert jede Scheibe nur noch ihre eigene Bereichsdatei.

**Vorführung:** `pnpm serve:betreiber:throwaway`, anmelden. Die Hülle sieht aus wie bisher, weil noch kein Bereich Inhalt hat; die Seitenleiste zeigt der Prototyp `betreiber-kunden/`, den Seitenwechsel belegen die Tests. Sichtbar wird sie mit dem ersten Bereich (AP-215).

## Einordnung

- **Berührt:** [STACK] ADR 0032 (Design-System „Fokus“), ADR 0071 (kein Browser-Speicher, kein Service Worker) · [OFFEN] nichts
- **Business Brain:** kein Bezug
- **Nicht Teil dieses Pakets:** Inhalte der Bereiche, Datenbank, neue Server-Wege mit Daten, neue Abhängigkeit (kein Router-Paket)

## Abnahmekriterien

- [x] Seitenleiste und Seitenwechsel über eigene Pfade; Neuladen und Zurück funktionieren — `router.test.tsx`, `Shell.navigation.test.tsx`
- [ ] Je Bereich (Kunden, Preisliste, Rechnungsdaten) gibt es eine eigene Datei in der App und einen eigenen Platz in der Bereichsliste des Servers; ein neuer Bereich ändert sonst keine geteilte Datei — geprüft: Kunden und Preisliste in der App, alle drei auf dem Server (`areas.test.tsx`, `operator-areas.test.ts`); nicht gebaut: Rechnungsdaten in der App, laut AP-215 als Block auf der Kundenseite vorgesehen (S4b, braucht Sirats Ansage)
- [x] Bereiche ohne Inhalt erscheinen nicht in der Seitenleiste; ohne sichtbaren Bereich gibt es keine Seitenleiste, „Abmelden“ bleibt im Kopf — `Shell.navigation.test.tsx`
- [x] Der Anmelde-Test im Browser läuft unverändert; axe hell und dunkel ohne Befund — `e2e/betreiber-anmeldung.spec.ts`; grün auf GitHub (#312)
- [x] Kein Browser-Speicher, kein Service Worker, keine neue Abhängigkeit — `Shell.navigation.test.tsx`, `no-service-worker.test.ts`; nur React und `@fluvo/schemas` als Abhängigkeit
- [x] `pnpm check:throwaway` grün — siehe Phase 5

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-design-system`, `fluvo-accessibility` | Baustein Seitenleiste, Tastatur und Fokus |
| 2 | `tdd-guide` | Tests zuerst: Seitenwechsel, Seitenleiste |
| 3 | `code-reviewer`, `react-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 4 | `e2e-runner` | Browser-Test |

## Schritte

1. Baustein Seitenleiste im Design-System ergänzen — erledigt 2026-12-10.
2. Eigener kleiner Seitenwechsel über `pushState` und `popstate`, Seitenleiste, Bereichsliste der App mit Platzhaltern.
3. Platzhalter je Bereich in `OPERATOR_AREAS` auf dem Server.
4. Browser-Test, Prüfung, Vorführung.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am 2026-12-10
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot: 35 von 37 neuen (Seitenleiste, Seitenwechsel, Bereichslisten fehlten)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `/review` durch `code-reviewer` (zweimal), `react-reviewer`, `security-reviewer`, `a11y-architect` (ohne Vorwissen), Blocker: keine; Hinweise eingearbeitet
- [x] 5 · Verifizieren — `/verify`: `pnpm check:throwaway` grün · Browser-Test der Anmeldung mit axe hell und dunkel grün · `pnpm audit --prod`: drei bekannte Meldungen (1 niedrig, 2 mittel), nicht aus diesem Paket
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-12-10; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Planfreigabe und Code-Ansage: erteilt 2026-12-10
- Design-System: entschieden 2026-12-10 — Baustein `SideNav` ergänzt (Repo und „flovu Fokus“), Beispiel im Prototyp `betreiber-kunden/`; offen: Prüfung in Safari mit VoiceOver und im Kontrastdesign
- Startseite: Zeigt `/` bis zur Übersicht die Kundenliste? Empfehlung: ja (angefragt 2026-12-10)

## Ergebnis

Gerüst der Betreiber-App mit Seitenleiste, eigenen Adressen je Seite und Bereichsliste auf `main` (#312). Offen: Kriterium 2 für die Rechnungsdaten.
