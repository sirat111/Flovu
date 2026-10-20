# AP-041 · Prototyp: Annahme · Anmelden

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-10-18 · **Zuletzt geändert:** 2026-10-18
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** K10
- **Entsteht Code?** nein (Prototyp)
- **Phase:** —
- **Rang:** 4.21 — Notwendigkeit: dritte Seite der Annahme; ohne Anmeldung keine Zuordnung „wer hat was angelegt“
- **Epic:** AP-038
- **In Arbeit seit:** 2026-10-18 · **Fertig am:** 2026-10-18

## Ziel

> Als Aushilfe am Tresen will ich mich mit einem Tipp auf meinen Namen und meinem PIN am Tablet anmelden, damit alles, was ich anlege, ändere oder storniere, mir zugeordnet ist.

Prototyp-Seite `prototyp/annahme-anmelden/` aus dem Design-System „Fokus“: Person antippen, PIN eingeben, anmelden; Personenwechsel am geteilten Tablet; Abmelden. **Ohne Schicht** (ADR 0033): kein Schichtbeginn, kein Wechselgeld, kein Abschluss je Mitarbeiter.

## Einordnung

- **Berührt:** FA-19 (Nachtrag ADR 0033: Schicht ruht, Anmeldung bleibt), ADR 0025 (Person + PIN, Sperre 5/5 Min, eine aktive Person je Gerät, 24-h-Deckel, generische Fehler), ADR 0033 · Schemas `sign-in.ts`, Routen `POST /auth/login`, `POST /auth/logout`
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Mitarbeiter und PIN anlegen, Gerät registrieren oder sperren (Inhaber-Seite „Mitarbeiter und Geräte“, Scheibe 12), Offline-Anmeldung (Q11, ADR 0013), Inhaber-Login per E-Mail, Produktionscode

## Abnahmekriterien

- [x] Ablauf Person antippen → PIN → angemeldet → Übersicht; Personenwechsel und Abmelden
- [x] Zustände: normal, leer (niemand angelegt), PIN falsch, gesperrt, Gerät nicht eingerichtet, offline, Personenwechsel (jemand ist angemeldet), Anmeldung abgelaufen
- [x] Nur Antworten, die das Backend gibt: generisch „PIN stimmt nicht“ (401, keine Zahl verbleibender Versuche), „gesperrt“ (423, ohne Uhrzeit); fehlende Teile als Lücke markiert
- [x] Nur Tokens und Bausteine aus dem Design-System; neue Baustein-Kandidaten erst nach Sirats Ja ins Design-System
- [x] Prüfungen wie in AP-038 (Kontrast, Überlauf, Tippziele bei 1280/800/390/360, hell und dunkel; `a11y-architect`)
- [x] Sirat hat die Seite gesehen und bestätigt (2026-10-18, mit Navigationsleiste)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis + Skill `fluvo-design-system` | Seite aus Bausteinen entwerfen |
| 2 | `a11y-architect` | Barrierefreiheit |
| 3 | Sirat | Durchsicht und Bestätigung |

## Braucht von Sirat

- Durchsicht der Seite (2026-10-18).

## Ergebnis

Abgenommen von Sirat am 2026-10-18 („Passt.“).

- **Seite** `prototyp/annahme-anmelden/` (Startbefehl „prototyp“, Übersicht `prototyp/index.html` → „Anmelden“). Tablet quer: Personen links, PIN rechts auf einem Bildschirm; Tablet hoch und Handy: erst Person, dann PIN. Eigenes Ziffernfeld (64 px je Taste, unten Löschen · 0 · Anmelden) statt Bildschirmtastatur; PIN nur als Punkte, 4–6 Ziffern, Anmelden ab 4. Hardware-Tastatur: Ziffern, Rücktaste, Enter, Escape.
- **Navigationsleiste unten (Sirat 2026-10-18):** statt eines Knopfs im Kopf eine feste Leiste am unteren Rand (`shared/nav.css`, `shared/nav.js`), **mittig nebeneinander in der Form des Umschalters** wie „+ Lieferung · + Abholung · + Mitnehmen“ und **nur mit Symbolen**, Streifen **durchsichtig** — nur die Gruppe schwebt (Nebenfläche + Schatten für Schwebendes), damit auf dem Handy nichts abgeschnitten wird (Sirat 2026-10-18; Tippziel 52 × 64 px, Name für Vorleser unsichtbar im Link, Tooltip): erst die Ansichten (heute nur „Bestellungen“; spätere kommen dazu, erfundene werden nicht gezeigt), daneben die angemeldete Person → Anmeldeseite (Person wechseln, abmelden). **Folge:** Der Name der angemeldeten Person ist nirgends mehr sichtbar zu lesen (nur Tooltip/Vorleser) — mit Sirat klären, ob das so bleiben soll. In Übersicht und Anmelden (dort nur, solange jemand angemeldet ist; ersetzt „Zurück zur Übersicht“). Die Bestellung von Hand bleibt ohne Leiste (eine Aufgabe, eigene Fußknöpfe und Eingangs-Leiste unten). Seitenblatt und Schleier liegen über der Leiste; Meldungen rücken über sie.
- **Fehler nur so genau wie das Backend:** „PIN stimmt nicht“ (401, ohne Restversuche); „Zu viele falsche Versuche … in 5 Minuten“ (423, ohne Uhrzeit). „Gerät nicht eingerichtet“ erscheint, wenn die Personenliste fürs Gerät abgelehnt wird (der Login selbst unterscheidet das bewusst nicht).
- **Lücken im Backend** (auf der Seite markiert): (1) Route, die dem registrierten Gerät die Liste aktiver Personen liefert (Variante A aus ADR 0025 braucht sie); (2) Abfrage „wer ist an diesem Gerät angemeldet“ (Cookie ist HttpOnly, der Client sieht es nicht) — für den Hinweis „Jana ist angemeldet“ und den Kopf der Übersicht; (3) Gerät einrichten durch den Inhaber (heute Betreiber-Bootstrap, Scheibe 12).
- **Bausteine übernommen (Sirat 2026-10-18):** im Repo `design-system/bausteine.css` (Abschnitt „Anmelden und Navigation“) und im Artifact „fluvo Fokus“ Version 5 (`bundle.css`, neue Bausteine `NavBar`, `PinPad`, `PersonTile` mit README und Vorschau, `Notice` um `note--info` ergänzt, Markenbuch-Seitenaufbau: Person nicht mehr im Kopf, neu Punkt 6 Navigationsleiste; Referenz-Screen mit Leiste). Repo ↔ Artifact maschinell abgeglichen: keine Abweichung; `kontrast.mjs` grün; `shared/nav.css` aufgelöst. Vorher Kandidaten: „Hinweis neutral“ (`note--info`, Info-Rollen), Personenkachel (`person`), Ziffernfeld mit PIN-Punkten (`keys`, `dots`), Navigationsleiste (`nav`, in `shared/nav.css`). Mit der Leiste ändert sich der Seitenaufbau im Markenbuch (Punkt 1 „Kopf … angemeldete Person“, neu Punkt „Navigationsleiste“) — nach Sirats Ja dort nachziehen.
- **Geprüft:** maschinell 2 Themen × 4 Breiten (1280/800/390/360) × 9 Zustände — kein Überlauf, alle Tippziele ≥ 44 px, keine Schrift unter 15 px, jeder sichtbare Text ≥ 4,5:1 (1024 Texte, 518 Knöpfe); `kontrast.mjs` grün. `a11y-architect`: kein Blocker; vier „sollte“ (PIN-Fortschritt und Fehler über dauerhafte Live-Regionen statt neu eingefügter, Fokus nach Personenwahl auf die PIN-Überschrift, Fehlertext per `aria-describedby` am Anmelden-Knopf) und zwei „kann“ (Fokus nach Abmelden, Prototyp-Marken `aria-hidden`) umgesetzt und im Browser nachgeprüft.
