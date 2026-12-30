# AP-038 · Prototyp aller Oberflächen (K10)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-12-30
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (klickbarer Prototyp mit erfundenen Daten, kein Produktionscode)
- **Phase:** —
- **Rang:** 4.18 — Notwendigkeit: ohne Entwurf keine Seite in `apps/web-staff`; offen ist Sirats Bestätigung der Inhaber-Seiten
- **Epic:** —
- **In Arbeit seit:** 2026-10-18 · **Fertig am:** —

## Ziel

> Als Sirat will ich alle Oberflächen von fluvo als klickbaren Prototyp sehen und ausprobieren, damit die echte App danach ohne Gestaltungsfragen gebaut werden kann.

Jede Seite entsteht als Scheibe aus dem Design-System „Fokus“ (ADR 0032): Bausteine und Tokens aus `docs/konzept/oberflaechen/design-system/`, Inhalt aus den echten Schemas, alle Zustände. Erst wenn alle Pilot-Seiten stehen und Sirat sie bestätigt hat, beginnt die Implementierung (eigene APs mit Arbeitszyklus).

## Einordnung

- **Berührt:** [STACK] Design-System „Fokus“ (ADR 0032) · [STACK] React + Vite für die spätere App (Briefing) — der Prototyp ist bewusst einfaches HTML/JS · [OFFEN] Q53 (Tablet-Modell), Q61 (Test mit Aushilfe)
- **Business Brain:** nichts Neues
- **Nicht Teil dieses Pakets:** Produktionscode, Backend-Änderungen, Seiten außerhalb des Piloten-Schnitts (siehe „Später“)

## Abnahmekriterien

- [ ] Jede Pilot-Seite unten ist im Prototyp klickbar, mit den Zuständen normal, leer, Hinweis/Fehler, offline (wo sinnvoll Stoßzeit)
- [ ] Nur Tokens und Bausteine aus dem Design-System; fehlende Bausteine zuerst dort ergänzt (Repo `bausteine.css` **und** Artifact)
- [ ] Je Seite geprüft: `kontrast.mjs` grün, kein Überlauf und Tippziele ≥ 44 px bei 1280/800/390/360 px, Kontrast jedes Textes in hell und dunkel
- [ ] Nur Felder und Zustände, die es im Backend gibt (fehlende als Lücke markiert, nicht erfunden)
- [ ] Sirat hat jede Seite gesehen und bestätigt

## Scheiben

| # | Seite | Fälle | Stand |
|---|---|---|---|
| 1 | Annahme · Übersicht (Default View) | FA-06, FA-15 | fertig — `prototyp/annahme-uebersicht/` (Referenz) |
| 2 | Annahme · Bestellung von Hand | FA-05 | fertig — [AP-039](AP-039-prototyp-bestellung-von-hand.md) |
| 3 | Annahme · Anmelden (ohne Schicht, ADR 0033) | FA-19 | fertig — [AP-041](AP-041-prototyp-anmelden.md) |
| 4 | Annahme · Bestellung ändern oder stornieren | FA-11 | fertig — [AP-042](AP-042-prototyp-aendern-stornieren.md) |
| 5 | Annahme · Übergeben und nie abgeholt (ohne Geld, ADR 0033) | FA-15 | fertig — [AP-043](AP-043-prototyp-uebergeben-nie-abgeholt.md) |
| 5a | Annahme · Heute (alle Bestellungen des Tages) | FA-06, FA-16 | fertig — [AP-044](AP-044-prototyp-heute.md) |
| ~~6~~ | ~~Annahme · Abschluss je Mitarbeiter~~ | FA-16 | **gestrichen** (Sirat 2026-10-18): ruht mit ADR 0033 |
| 7 | Annahme · Internet fällt aus | FA-14, ADR 0013 | fertig — [AP-045](AP-045-prototyp-internet-faellt-aus.md) |
| 8 | Inhaber · Tagesabschluss (ohne Geld, ADR 0033) | FA-16 | gebaut, Durchsicht offen — [AP-046](AP-046-prototyp-tagesabschluss.md) |
| 8a | Inhaber · Übersicht (Einstieg des Bereichs) | — | gebaut, Durchsicht offen — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 9 | Inhaber · Speisekarte pflegen | FA-12 | gebaut, Durchsicht offen — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 10 | Inhaber · Lieferzonen | FA-17 | gebaut, Durchsicht offen — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 11 | Inhaber · Öffnungszeiten und Urlaub | FA-18 | gebaut, Durchsicht offen — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 12 | Inhaber · Mitarbeiter und Geräte | AP-026, AP-027 | gebaut, Durchsicht offen — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 13 | KI an/aus, Annahmestopp | FA-13, FA-23 | gebaut, Durchsicht offen; Server für KI an/aus fertig ([AP-236](AP-236-voice-ein-aus.md)), für den Annahmestopp fehlt er — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| 13a | Inhaber · Protokoll | FA-12, FA-18 | gebaut, Durchsicht offen; Lese-Route fehlt — [AP-079](AP-079-prototyp-inhaber-bereich.md) |
| — | Später: Bon-Layout, Betreiber-Zentrale, Fahrer, Website | FA-06, FA-20–22, ADR 0008 | nicht im Piloten-Schnitt |

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit je Seite |
| 3 | Sirat | Durchsicht und Bestätigung je Seite |

## Braucht von Sirat

- Bestätigung der Inhaber-Seiten (AP-046, AP-079). Die Durchsicht läuft seit 2026-11-09 an der echten App statt am Prototyp (AP-079). Offen: Gilt die Abnahme der gebauten Seiten vom 2026-11-11 (AP-098) auch als Bestätigung der Entwürfe? Dann lassen sich AP-046 und AP-079 abschließen und die Kriterien oben einzeln abhaken. Nicht gebaut ist der Annahmestopp (FA-23).

## Ergebnis

Ordner `docs/konzept/oberflaechen/prototyp/` mit Übersicht `index.html`, gemeinsamen Daten und Verhalten in `shared/`, je Seite ein Unterordner. Startbefehl „prototyp“ (Port 4794). Bausteine-CSS liegt seit 18.10. als `design-system/bausteine.css` im Repo (Q58).

**Übersicht, Änderungen Sirat 2026-10-18:**

- **Jetzt-Leiste zeigt die zugesagte Uhrzeit:** Groß steht nicht mehr die Restzeit bis zum Selbstdruck, sondern die Uhrzeit, für die die Bestellung zugesagt ist (Lieferung nach der Zone, Abholung nach dem Abhol-Zeitwert; bei KI-Bestellungen das, was die KI gesagt hat). Ein Tipp darauf öffnet die **Zeitwahl** (statt nativer Auswahlliste, Sirat 2026-10-18: „sieht veraltet aus“): eine schwebende Fläche unter der Uhrzeit mit großen Zeit-Knöpfen im Raster (Lieferung 15 Min bis 2 Std, Abholung 10 bis 60 Min), je Uhrzeit und Dauer, die zugesagte markiert mit „jetzt“ und Rahmen; ein Tipp wählt und schließt, Escape oder Tipp daneben schließt ohne Änderung. Gleiches Muster wie die Lieferzeit-Knöpfe der Bestellung von Hand. Baustein-Kandidat „Zeitwahl“ (Jetzt-Leiste), geht nach Sirats Ja ins Design-System; dabei Markenbuch-Satz „48 px = Restzeit“ auf „zugesagte Uhrzeit“ ändern. Die Änderung gilt nur für diese Bestellung. Die Restzeit bis zum Selbstdruck (ADR 0010) steht klein in der Zeile darüber und im Balken. **Backend fehlt:** zugesagte Zeit je Bestellung speichern und ändern (`confirmed_minutes`, wie bei AP-039); die KI müsste die genannte Zeit mitgeben.
- **Jetzt-Leiste schlanker (Sirat 2026-10-18):** neben der Uhrzeit nur noch Zustand („Neue KI-Bestellung“, „Unquittiert gedruckt“, „7 Min über der Zeit“) und „Nummer · Art · Adresse mit Ort“ — kein Preis, kein Name, kein Satz zur Zeit. Die Restzeit bis zum Selbstdruck zeigen Balken, Spalte „Quittieren“ („KI · noch 0:40“) und der Vorlesetext.
- **Adresse vollständig:** Jetzt-Leiste und Zeilen zeigen Straße, Hausnummer und Ort ganz (in den Zeilen als eigene Zeile unter dem Namen), damit man die Richtung sieht.
- **fluvo kassiert nicht (ADR 0033):** „Kassieren …“ heißt „Abgeholt“ bzw. „Übergeben“, Spalte „Abholung und Mitnehmen“, „angemeldet seit“ statt Schicht, keine Kassen-Hinweise.
- **Entscheidung Sirat 2026-10-18 — dunkles Thema „Graphit“:** Nach dem Vergleich der Startseite und aller Seiten in vier Paletten (heute Teal-Schwarz, Graphit, Nachtblau, Espresso) wählt Sirat **Graphit**: neutrales Dunkelgrau ohne Farbstich (Grund `#111315`, Fläche `#1c2023`, Spalte `#16191c`, Schrift `#f2f5f5`); Teal, Orange, Rot, Sky bleiben. Übernommen in `design-system/tokens.css` (beide dunklen Blöcke) und ins Artifact „fluvo Fokus“ (Version 4: `tokens.json`, Markenbuch); `kontrast.mjs` grün, Repo und Artifact ohne Abweichung. Erkundung (Vergleichsseite, Farbwahl in der Leiste) wieder entfernt.
- **Navigationsleiste unten (Sirat 2026-10-18, mit AP-041):** feste Leiste am unteren Rand, mittig in Umschalter-Form, nur Symbole: Ansichten (heute „Bestellungen“) und daneben die angemeldete Person; Platz für spätere Ansichten. Seit 18.10. Baustein `NavBar` im Design-System (Repo und Artifact Version 5, Seitenaufbau im Markenbuch angepasst); Markup kommt aus `prototyp/shared/nav.js`.
