# AP-046 · Prototyp: Inhaber · Tagesabschluss

- **Status:** freigegeben
- **Angelegt:** 2026-10-19 · **Zuletzt geändert:** 2026-11-02
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.26 — Notwendigkeit: erste Inhaber-Seite; ohne Tagesabschluss bleiben Storno-Fenster offen und Tageszahlen ungesichert
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-19 · **Fertig am:** —

## Ziel

> Als Inhaber will ich am Ende des Geschäftstags vom Handy sehen, was noch offen ist, es beenden und den Tag abschließen, damit nichts lautlos offen bleibt und die Zahlen des Tages feststehen.

Ohne Geld (ADR 0033): Der Abschluss je Mitarbeiter ruht; der Tagesabschluss ist ein Tor „keine heute fällige Bestellung mehr offen“. Seite für das Handy zuerst, funktioniert auch am Tablet.

## Einordnung

- **Berührt:** FA-16 (Schritt b, Nachtrag ADR 0033, Runde 63: vergessener Abschluss sperrt nichts), K3 (Enden, kein Storno nach dem Abschluss), FA-15/K3 (Ende mit Grund), ADR 0007 (nur der Inhaber schließt) · Schemas `close-business-day.ts`, `business-day-reads.ts` (`listUnclosedBusinessDays`, `countEndReasonsByActor`) · Route `POST /business-days/close`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Inhaber-Anmeldung per E-Mail-Link, weitere Inhaber-Seiten (Scheiben 9–12), Erstattung, Produktionscode

## Abnahmekriterien

- [x] Stand des Tages: noch offen (mit Liste und „Beenden“), bereit, abgeschlossen; Vortag nicht abgeschlossen als Hinweis, Betrieb läuft weiter
- [x] Offene Bestellung beenden: geliefert/abgeholt, nicht zugestellt/nie abgeholt mit Grund, storniert mit Grund
- [x] Zahlen des Tages (Anzahlen, Summe laut Bons ohne Kassier-Anspruch), Storno und „nicht abgeholt“ je Mitarbeiter
- [x] „Tag abschließen“ gesperrt mit Grund, solange etwas offen ist; Bestätigung mit Folgen (kein Storno mehr)
- [x] Nur Felder und Zustände, die es im Backend gibt; Lücken markiert
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [ ] Sirat hat die Seite gesehen und bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht (2026-10-19). Pausiert am 2026-11-02 für [AP-079](AP-079-prototyp-inhaber-bereich.md), der den Klär-Platz belegt; die Seite ist gebaut und wird zusammen mit dem übrigen Inhaber-Bereich durchgesehen. Sie hat dabei Leiste und Zurück-Link bekommen.

## Ergebnis

Zwischenstand 2026-10-19 (gebaut, Durchsicht durch Sirat steht aus):

- **Seite** `prototyp/inhaber-tagesabschluss/`, Handy zuerst (eine Spalte, höchstens 760 px), auch am Tablet. Kopf „Inhaber Sven · 23:40“, Überschrift „Tagesabschluss Fr 16.10.“ mit Geschäftstag.
- **Stand-Karte** oben mit der einen Handlung: „Noch 3 Bestellungen offen … Nichts wird automatisch geschlossen“ und „Fr 16.10. abschließen“ gesperrt mit Grund; „Alles beendet“ (ruhige Fläche) und freigegeben; nach dem Abschluss „Fr 16.10. ist abgeschlossen · um 23:41 von Sven · Zahlen stehen fest, kein Storno mehr, Kulanz außerhalb“.
- **Noch offen:** jede heute fällige offene Bestellung mit „Beenden“. Blatt „Bestellung … beenden“: „Wie ist sie ausgegangen?“ (Geliefert/Abgeholt/Übergeben · Nicht zugestellt/Nie abgeholt · Storniert), bei den beiden letzten Grund Pflicht aus der festen Liste, Freitext nur bei „Sonstiges“. Nach dem letzten Beenden: „Alles beendet“ wird angesagt.
- **Bestätigung** „Fr 16.10. abschließen?“ mit den Folgen als Liste.
- **Zahlen des Tages** (Anzahlen: Bestellungen, geliefert oder abgeholt, storniert, nicht abgeholt oder zugestellt; KI und von Hand) und **Summe laut Bons** mit dem Satz „fluvo kassiert nicht: Das ist die Summe der Bons, nicht das Geld in der Kasse. Papier-Bestellungen aus einem Ausfall sind nicht enthalten.“ Tabelle **Storno und Nicht abgeholt je Person** (FA-16, Runde 56).
- **Vortag nicht abgeschlossen** (FA-16 9a): Hinweis „Do 15.10. ist noch nicht abgeschlossen · Betrieb läuft normal weiter“ mit „Do 15.10. ansehen“ → dort abschließen. Derselbe Hinweis erscheint in der Annahme-Übersicht (Zustand „Vortag offen“).
- **Lücken im Backend** (markiert): Lese-Route für die Tageszahlen (`countEndReasonsByActor`, `listUnclosedBusinessDays` sind im Kern gebaut, ohne HTTP-Route). `closeBusinessDay` meldet heute noch Schicht- und Abschluss-Blocker, die mit ADR 0033 entfallen (AP-040). Inhaber-Anmeldung per E-Mail-Link fehlt.
- **Geprüft:** maschinell 2 Themen × 4 Breiten × 7 Zustände (56 Ansichten, 1624 Texte) ohne Befund; vorher behoben: „Beenden“ hatte dieselbe Fläche wie die Zeile und ist jetzt Haupthandlung der Zeile.
- **`a11y-architect`:** ein Blocker, den die Messung nicht sah — die Tabelle „je Person“ trug die Klasse `.people`, die der Baustein Personenkachel schon belegt; sie wurde als Raster gezeichnet und verlor ihre Tabellen-Bedeutung. Behoben (eigene Klasse `.byperson`, wieder `display: table`). Ebenfalls behoben: die gewählte Antwort in „Wie ist sie ausgegangen?“ war nur am Flächenton erkennbar (jetzt Umriss wie bei den Chips); beim letzten Beenden überschrieb „Alles beendet“ das Ergebnis (jetzt eine Ansage). Offen als Hinweis: Einfachauswahl als Radiogruppe statt `aria-pressed` (Konvention des Design-Systems).
- **Für die Durchsicht:** Der Baustein `Segmented` markiert „gewählt“ überall nur über den Flächenton (`surface-3` auf `surface-2`). Hier auf der Seite mit Umriss ergänzt; gehört nach Sirats Ja in den Baustein (betrifft auch Bestellart in der Eingabe und „Heute“). Lehre für die Messung: künftig auch prüfen, ob Seitenklassen Baustein-Namen überschreiben.
