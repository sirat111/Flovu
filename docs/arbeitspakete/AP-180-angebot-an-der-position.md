# AP-180 · Angebote S3: Angebot an der Position zeigen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-18 · **Zuletzt geändert:** 2026-11-19
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-18 („Ja, weiterbauen“)
- **Phase:** —
- **Rang:** 2.939913 — Nutzen: die Annahme kann den Preis erklären, der Bon nennt das Angebot; hängt an AP-179
- **Epic:** AP-175
- **In Arbeit seit:** 2026-11-18 · **Fertig am:** 2026-11-19

## Ziel

> Als Mitarbeiter in der Annahme will ich an jeder Position sehen, dass ein Angebot greift, damit ich dem Kunden den Preis erklären kann und der Bon stimmt.

Der Kern friert Angebotsname und Kartenpreis schon auf der Position ein (ADR 0065). Bisher zeigt sie niemand.

**Vorführung:** Sirat legt einen „Pizzatag“ für heute an, nimmt in der Annahme eine Pizza aus dem Angebot und eine außerhalb, sieht das Angebot nur an der ersten — auf dem Bestellzettel, im Detail und auf dem Bon. Danach schaltet er das Angebot aus und ändert die Bestellung: Die Pizza behält ihr Angebot.

## Einordnung

- **Berührt:** ADR 0065 Punkt 4 (Angebotsstand als Pflichtfeld in allen Lese-Wegen), ADR 0051 (Notbetrieb-Stand ohne Beträge), Q91 (Darstellung auf dem Bon, für den Tagespreis mündlich beantwortet), [OFFEN] Q92 (Preisangabenrecht)
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Angebotspreis in der Speisekarte und an den Größen-Knöpfen der Annahme (eigene Scheibe), Kombi, Feiertage

## Abnahmekriterien

- [x] Am Angebotstag zeigt der Bestellzettel (Anlegen und Ändern) Angebotsname, Angebotspreis und Kartenpreis je Position, alles vom Server; sonst nichts davon
- [x] Bestelldetail (Annahme, Inhaber, Heute) und Bon zeigen den eingefrorenen Stand, auch nach Umbenennen, Ausschalten oder Entfernen des Angebots
- [x] Vorschau und angelegte Bestellung nennen dasselbe Angebot und denselben Betrag
- [x] Beim Ändern behält eine unberührte Position ihr Angebot, auch wenn es inzwischen aus ist
- [x] Der Notbetrieb-Stand zeigt den Angebotsnamen; ein alter Stand wird einmal verworfen
- [x] Die Liste der Angebote sagt, wenn ein Angebot heute nicht gilt (aus der Vorführung von AP-179)
- [x] Zwei-Tenant-Tests für Vorschau, Detail und Notbetrieb; keine Rechnung in der App
- [x] Prototyp-Abgleich; `pnpm check` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | Zerlegung (erledigt) |
| 2 | `tdd-guide` + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-printing`, `fluvo-design-system` | Tests zuerst, Umsetzung |
| 3 | `code-reviewer`, `type-design-analyzer`, `tenant-isolation-guard`, `compliance-guard`, `react-reviewer`, `a11y-architect` | Prüfen |

## Schritte

Plan vom `planner` (2026-11-18). Feldform in allen Lese-Schemas: `offer` als Pflichtfeld, leer bei Positionen ohne Angebot.

1. Vorschau liefert das Angebot je Position.
2. Bestelldetail liest den eingefrorenen Stand.
3. Bon: Zeile mit Angebotsname und Kartenpreis unter der Position; der Betrag rechts bleibt der Angebotsbetrag.
4. Entwurf im Prototyp, dann Bestellzettel und Detail in der App.
5. Ändern absichern (Tests; waren nie rot, reine Absicherung).
6. Notbetrieb-Stand mit Angebotsname.
7. Hinweis „gilt heute nicht“ in der Liste; Vorführ-Skript ergänzen.

Alle Schritte gebaut. Wortlaut: in der App „Angebot Pizzatag · je 7,00 € statt 9,50 €“, auf dem Bon „Angebot Pizzatag (Karte je 9,50 €)“. Während die Vorschau rechnet, steht „Angebot Pizzatag · wird geprüft“ ohne Betrag.

Offen nach der Prüfung (kein Blocker):

- Eine App-Fassung aus dem Zwischenspeicher lehnt die neue Antwort des Servers ab, bis sie neu geladen hat: keine Summe, kein Detail. Bis zur Entscheidung nur in ruhigen Zeiten ausliefern.
- Ohne Verbindung zeigt der Bestellzettel kein Angebot.
- Tests fehlen für: Position löschen, einfügen oder umsortieren während die Vorschau rechnet; „wird geprüft“ beim Ändern; Bon mit 40 Zeichen Name ohne Leerzeichen.
- „Gilt heute nicht“ wird beim Laden berechnet und über die Tagesgrenze nicht aufgefrischt.
- Der Umbruch langer Namen ist im Design-System „fluvo Fokus“ außerhalb des Repos nicht nachgezogen.
- **Ungeprüft:** Aussehen im Browser (hell, dunkel, schmal), Vorleser am Gerät.

## Arbeitszyklus

- [x] 1 · Planen — Plan vom `planner`; **Sirat am 2026-11-18: weiterbauen ohne Freigabe je Schritt**
- [x] 2 · Testen zuerst — Tests geschrieben, waren rot (je Schritt durch `tdd-guide`)
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `tenant-isolation-guard`, `compliance-guard`, `react-reviewer` (zweimal), `a11y-architect` (ohne Vorwissen), Blocker: keine
- [x] 5 · Verifizieren — `pnpm check` in der CI grün; `pnpm audit --prod` ohne Befund; keine Geheimnisse im Diff; Zwei-Tenant-Tests für die neuen Routen vorhanden
- [x] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am 2026-11-19 (lokal im Browser)

## Braucht von Sirat

- Q91 (Tagespreis): beantwortet am 2026-11-18 — Sirat: von der Steuerberaterin bestätigt. Der Bon druckt den Angebotsbetrag und nennt den Kartenpreis als Hinweis.
- Q91 schriftlich: von Sirat am 2026-11-18 zurückgestellt (Fragen an die Steuerberaterin vorerst nicht verfolgen).
- Q92: Anwalt zur Gegenüberstellung von Kartenpreis und Angebotspreis fragen.

## Ergebnis

Gemergt als #216, von Sirat am 2026-11-19 vorgeführt und bestätigt. Bestellzettel, Detail und Notbetrieb im Browser gezeigt; den Bon belegen nur die Tests, gedruckt wurde nicht. Offene Reste stehen oben unter „Offen nach der Prüfung“.
