# AP-038 · Prototyp aller Oberflächen (K10)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (klickbarer Prototyp mit erfundenen Daten, kein Produktionscode)
- **Phase:** —
- **Rang:** 4.18 — Notwendigkeit: Sirat will alle Oberflächen fertig gestalten, bevor sie in `apps/web-staff` implementiert werden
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

## Scheiben (Reihenfolge mit Sirat bestätigen)

| # | Seite | Fälle | Stand |
|---|---|---|---|
| 1 | Annahme · Übersicht (Default View) | FA-06, FA-15 | fertig — `prototyp/annahme-uebersicht/` (Referenz) |
| 2 | Annahme · Bestellung von Hand | FA-05 | [AP-039](AP-039-prototyp-bestellung-von-hand.md) |
| 3 | Annahme · Anmelden und Schicht beginnen | FA-19 | offen |
| 4 | Annahme · Bestellung ändern oder stornieren | FA-11 | offen |
| 5 | Annahme · Kassieren und übergeben, nie abgeholt | FA-15 | offen |
| 6 | Annahme · Abschluss je Mitarbeiter | FA-16 | offen |
| 7 | Annahme · Internet fällt aus | FA-14, ADR 0013 | offen |
| 8 | Inhaber · Tagesabschluss | FA-16 | offen |
| 9 | Inhaber · Speisekarte pflegen | FA-12 | offen |
| 10 | Inhaber · Lieferzonen | FA-17 | offen |
| 11 | Inhaber · Öffnungszeiten und Urlaub | FA-18 | offen |
| 12 | Inhaber · Mitarbeiter und Geräte | AP-026, AP-027 | offen |
| 13 | KI an/aus, Annahmestopp | FA-13, FA-23 | Backend fehlt noch — mit Sirat klären |
| — | Später: Bon-Layout, Betreiber-Zentrale, Fahrer, Website | FA-06, FA-20–22, ADR 0008 | nicht im Piloten-Schnitt |

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit je Seite |
| 3 | Sirat | Durchsicht und Bestätigung je Seite |

## Braucht von Sirat

- Reihenfolge der Scheiben bestätigen (angefragt 2026-10-18).
- Je Seite: Durchsicht.

## Ergebnis

Ordner `docs/konzept/oberflaechen/prototyp/` mit Übersicht `index.html`, gemeinsamen Daten und Verhalten in `shared/`, je Seite ein Unterordner. Startbefehl „prototyp“ (Port 4794). Bausteine-CSS liegt seit 18.10. als `design-system/bausteine.css` im Repo (Q58).
