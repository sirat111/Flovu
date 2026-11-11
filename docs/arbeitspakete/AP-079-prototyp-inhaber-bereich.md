# AP-079 · Prototyp: Inhaber-Bereich komplett

- **Status:** freigegeben (pausiert)
- **Angelegt:** 2026-11-02 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-02: „die Inhaberseite, also komplett“)
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (klickbarer Prototyp mit erfundenen Daten, kein Produktionscode)
- **Phase:** —
- **Rang:** 4.27 — Notwendigkeit: alle Oberflächen fertig gestalten, dann implementieren (Sirat); der Inhaber-Bereich ist der größte offene Teil
- **Epic:** AP-038
- **In Arbeit seit:** 2026-11-02 · **Fertig am:** —

## Ziel

> Als Inhaber will ich alles, was ich selbst einstellen darf, an einem Ort vom Handy aus erreichen und ausprobieren können, damit die echte Oberfläche danach ohne Gestaltungsfragen gebaut werden kann.

Sieben neue Seiten plus der schon gebaute Tagesabschluss (AP-046), verbunden über eine Übersicht und die Leiste unten. Handy zuerst, funktioniert auch am Tablet.

## Einordnung

- **Berührt:** K10 · FA-12, FA-13, FA-16, FA-17, FA-18, FA-23 · ADR 0025, ADR 0026, ADR 0032, ADR 0033 · [OFFEN] Q15, Q17, Q47
- **Business Brain:** nichts Neues
- **Nicht Teil dieses Pakets:** Produktionscode, Backend-Änderungen, Betreiber-Zentrale, Inhaber-Anmeldung (siehe „Braucht von Sirat“), bekannte Lieferorte (FA-24 ist noch Entwurf)

## Abnahmekriterien

- [x] Jede Seite klickbar, mit den Zuständen normal, leer (wo sinnvoll), Hinweis/Fehler, offline
- [x] Nur Tokens und Bausteine aus dem Design-System; neue Muster nur im Seitenlayout (`shared/inhaber.css`), `tokens.css` und `bausteine.css` unverändert
- [x] Geprüft: kein Überlauf und Tippziele ≥ 44 px bei 1280/800/390/360 px, Text ≥ 15 px, Kontrast jedes Textes in hell und dunkel
- [x] Nur Felder und Zustände, die es im Backend gibt; fehlende als Lücke markiert
- [x] `a11y-architect` hat die Seiten geprüft, keine offenen Blocker
- [ ] Sirat hat die Seiten gesehen und bestätigt

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seiten aus Bausteinen entwerfen, Inhalt aus Schemas und Anwendungsfällen |
| 2 | `a11y-architect` | Barrierefreiheit, unabhängig vom Bau |
| 3 | Sirat | Durchsicht und Bestätigung |

**Pausiert 2026-11-09 (Sirat):** angehalten zugunsten der Umsetzung im Epic [AP-098](AP-098-inhaberbereich-umsetzen.md). Die Seiten gelten dort als Vorlage; Sirats Durchsicht geschieht an der echten App statt am Prototyp.

## Braucht von Sirat

- Durchsicht aller Seiten (zusammen mit AP-046).
- Entscheidung: Wie meldet sich der Inhaber an? Briefing und FA-12 sagen E-Mail-Link, gebaut ist bisher PIN plus Gerät. Darum gibt es noch keine Anmelde-Seite. Neu seit 2026-11-05: Sirat will eine Restaurant-Anmeldung mit Bereichswahl, die Frage läuft in [AP-085](AP-085-restaurant-anmeldung-bereichswahl.md).
- Ergänzen (Sirat 2026-11-05): Die Speisekarte braucht die Zutatenliste je Gericht und die Ausgleichsregel für „Ohne“ ([AP-075](AP-075-positionen-bearbeiten.md)). Der Prototyp zeigt beides noch nicht.
- Entscheidung: Bekannte Lieferorte (FA-24) mit in den Inhaber-Bereich? Der Fall ist noch nicht mit Sirat durchgegangen.

## Ergebnis

Zwischenstand 2026-11-02 (gebaut, Durchsicht durch Sirat steht aus). Sieben neue Seiten unter `prototyp/inhaber-*`, gemeinsames Gerüst in `shared/inhaber.js` und `shared/inhaber.css`. `design-system/` ist unverändert. Der Tagesabschluss (AP-046) hat die Leiste und einen Zurück-Link bekommen.

- **Übersicht** `inhaber-uebersicht/`: Stand des Betriebs als eine Sache groß (Reihenfolge: KI gestört, Annahmestopp, KI aus, „Alles im Fluss.“), Tageszahlen, alle Bereiche, was die Annahme geändert hat.
- **Speisekarte** `inhaber-speisekarte/`: Suche, Kategorien, „momentan aus“, Preis je Größe, Extras je Größe, Allergene und Steuersatz nur mit Warnung, neuer Artikel (ohne Preis „Artikel konnte nicht angelegt werden, weil der Preis fehlt“, nichts gespeichert), von der Karte nehmen und wiederherstellen.
- **Lieferzonen** `inhaber-lieferzonen/`: je Zone Zeit, Gebühr, Mindestwert, Orte; doppelter Ort abgelehnt; fehlende Werte als Hinweis mit Folge für die KI; Tagesänderung der Annahme mit Zurücksetzen; Abholzeit; Zeitraster.
- **Öffnungszeiten** `inhaber-oeffnungszeiten/`: Wochenregel mit mehreren Fenstern und über Mitternacht, Tagesgrenze und Überschneidung geprüft; Urlaub, Feiertag, einzelner Tag, andere Zeiten; Warnung mit Liste der betroffenen Vorbestellungen, nichts wird automatisch storniert.
- **Mitarbeiter und Geräte** `inhaber-mitarbeiter/`: Person anlegen, PIN setzen (4–6 Ziffern), deaktivieren; Inhaber bleibt immer aktiv; Gerät einrichten und sperren.
- **KI und Annahmestopp** `inhaber-ki/`: Modus mit Tastencode, „Jetzt anrufen“, „Hat es geklappt?“; Abweichung vom Standard bleibt sichtbar; zwei Stopp-Stufen; automatische Pause und Betreiber-Sperre als Zustände. Modus und Stopp teilen sich die Seiten über die Sitzung, die Übersicht zeigt sie mit an.
- **Protokoll** `inhaber-protokoll/`: Änderungen nach Tag und Bereich, nur lesen.
- **Profil** `inhaber-profil/` (Sirat 2026-11-02): eigene Seite hinter dem Personen-Symbol der Leiste; wer angemeldet ist, Abmelden, Thema. Beides stand vorher unten auf der Übersicht.

**Tablet quer (Sirat 2026-11-02):** Ab 1024 px nutzen alle Inhaber-Seiten die ganze Breite und stellen ihre Abschnitte nebeneinander; Handy und Tablet hoch bleiben bei einer Spalte. Die Leiste unten steht jetzt auf jeder Inhaber-Seite.

**Rückmeldung Sirat 2026-11-02:** Die Übersicht gefällt; andere Seiten haben zu viel Text und sind visuell nicht klar genug. Als Muster ist „KI und Annahmestopp“ umgebaut: oben der Stand als eine Sache groß, Auswahl als Kacheln mit Symbol (`.choice`), Erklärungen auf wenige Wörter gekürzt, Einzelheiten erst im Blatt. Der Baustein ist ein Kandidat fürs Design-System. Auf Sirats Ja danach alle Seiten umgebaut: Lieferzonen als Karten mit drei großen Werten, Öffnungszeiten als Woche mit Zeitbalken und „heute“, Mitarbeiter, Geräte und Protokoll mit Symbolen, Speisekarte ohne Allergene in der Liste (außer dem Hinweis „Ohne Allergen-Angabe“), Tagesabschluss gekürzt. Die Regeln selbst sind unverändert, Erklärungen stehen jetzt knapper oder erst im Blatt.

**Abweichungen von den Vorgaben (für die Durchsicht):**

- Die Jetzt-Leiste steht hier ohne 48-px-Zahl und bleibt beim Scrollen nicht stehen: Beim Inhaber gibt es keine dringendste Bestellung, und auf dem Handy nähme sie zu viel Platz weg.
- Die Leiste unten hat vier Ansichten plus Person; mehr passt bei 360 px nicht. Lieferzonen, Öffnungszeiten, Mitarbeiter und Protokoll erreicht man über die Übersicht.
- „Gewählt“ ist lokal mit Häkchen und Rahmen in `--color-info` ausgeglichen (offener Punkt in `design-system/README.md`); nach Sirats Ja gehört das in die Bausteine.
- „Wieder aktivieren“ einer Person ist gezeichnet, gibt es im Backend aber nicht; markiert.

**Lücken im Backend (auf den Seiten markiert):**

- Speisekarte: Pflege-Befehle im Kern gebaut, aber ohne Route; Name, Nummer und Kategorie sowie Extras haben keinen Befehl; Liste archivierter Artikel fehlt.
- Lieferzonen und Öffnungszeiten: Pflegebefehl fehlt (Q47); Abhol-Zeitwert, Zeitraster und Tagesänderung sind nicht gebaut.
- KI und Annahmestopp: fehlt ganz, auch der Telefonanbieter als Angabe.
- Mitarbeiter und Geräte: Schreib-Routen stehen, Listen fehlen; wie das Geräte-Token aufs neue Gerät kommt, ist ungeklärt.
- Protokoll und Tageszahlen: Lese-Routen fehlen.

**Geprüft:** nach dem Umbau maschinell jede Seite in jedem Zustand (54 Zustände) bei 360/390/800/1024/1280 px, hell und dunkel (540 Ansichten): Überlauf, Tippziele, Text ab 15 px, Textkontrast. Abläufe automatisch durchgeklickt, einschließlich Fehlerfällen, Fokus und gemeinsamem Stand. Die Prüfung lief per Skript im Browser, nicht von Hand am echten Handy.

**`a11y-architect`:** zwei Blocker behoben (Fokus ging nach „Aufheben“ und „Wiederherstellen“ verloren, weil der Knopf verschwand). Ebenfalls behoben: Sperrgrund ist jetzt schon beim Fokussieren hörbar, Fehler zu Ort und Zeitfenster sind mit dem Feld verknüpft, Fokus aufs Preisfeld bei fehlendem Preis, „Grund wählen“ wird angesagt, zwei Knöpfe als Dialog-Öffner markiert. Offen als Hinweis: Einfachauswahl als Radiogruppe statt `aria-pressed` (Konvention des Design-Systems, wie schon bei AP-046).
