# AP-274 · Geräte-Code beim Einrichten sofort prüfen

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-24 · **Zuletzt geändert:** 2026-12-29
- **Herkunft:** Auftrag Sirat (Audit Dezember)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-23
- **Phase:** Vorführen und Sichern
- **Rang:** 2.95425 — Nutzen: Ein falsch kopierter Geräte-Code fällt sofort auf, nicht erst zwei Bildschirme später ohne Weg zurück
- **Epic:** —
- **In Arbeit seit:** 2026-12-24 · **Fertig am:** 2026-12-29

## Ziel

> Als Inhaber will ich beim Einrichten eines Tablets sofort erfahren, ob der Geräte-Code stimmt, damit ich nicht vor einem Bildschirm ohne Ausweg stehe.

Bisher speicherte das Tablet jeden Code ungeprüft; ein falscher fiel erst nach der Bereichswahl auf, und von dort führte kein Knopf zurück. Dazu zwei kleine Texte und die Ansage nach dem Löschen von Kundendaten.

**Vorführung** (nur bei Code): `pnpm demo`, Tablet neu öffnen, einen falschen Code einfügen: Der Satz steht am Feld, die Eingabe bleibt. Den richtigen Code mit Leerzeichen einfügen: Es geht weiter. Danach das Gerät im Inhaber-Bereich sperren und am Tablet „Annahme“ antippen: Der Knopf „Tablet einrichten“ führt zurück zum Feld.

## Einordnung

- **Berührt:** [STACK] ADR 0037 (Geräte-Code im Browser), ADR 0050 (Einfügen als Weg zum Einrichten), ADR 0066 (Löschweg). Keine Entscheidung geändert.
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** kürzerer Code, QR-Code oder Kurz-Code (Sirats Entscheidung), der Fragetext „Adresse merken?“ (ADR 0074), die Löschregel, Server, Schemas, Migration, neue Pakete.

## Abnahmekriterien

- [x] Beim Absenden fragt das Tablet den Server; ein falscher oder gesperrter Code wird nicht gespeichert, der Satz steht am Feld, die Eingabe bleibt.
- [x] Ohne Antwort des Servers geht es wie bisher weiter, und die Bereichswahl sagt, dass der Code noch nicht geprüft ist.
- [x] Zu viele Versuche: Der Bildschirm sagt es, gespeichert wird nichts.
- [x] „Dieses Tablet ist nicht als Annahme-Gerät eingerichtet“ hat einen Knopf zum Einrichten.
- [x] Ein gültiger gespeicherter Code geht nicht verloren: Ein neuer Code aus einem Link ersetzt ihn erst nach der Prüfung.
- [x] Das Feld schaltet Autokorrektur, Großschreibung und Rechtschreibprüfung ab; Leerzeichen und Umbrüche stören nicht.
- [x] Nach „Alles löschen“ zu einer Rufnummer sagt auch die Ansage für Vorleser, dass Bestellungen ohne Rufnummer nicht dabei sind.
- [x] Heißt die Person „Inhaber“, steht das Wort im Kopf und im Profil nur einmal; der Knopf heißt „Weiter zur PIN“.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Skills `fluvo-offline-pwa`, `fluvo-design-system`, `fluvo-accessibility`, `fluvo-compliance` | Regeln für Ausfall, Bausteine, Ansagen, Personendaten |
| 2 | `code-reviewer`, `react-reviewer`, `a11y-architect`, `security-reviewer`, `compliance-guard` | Prüfung ohne Vorwissen |

## Schritte

1. Tests für Einrichten, Rückfrage zum neuen Code, „nicht eingerichtet“, Löschansage und Texte.
2. Prüfung über den vorhandenen Abruf der Personenliste (`POST /api/auth/people`); keine neue Route.
3. Kleine Texte.

## Arbeitszyklus

- [x] 1 · Planen — Auftrag aus dem Audit-Programm, **Sirat hat freigegeben** am 2026-12-23
- [x] 2 · Testen zuerst — 29 neue oder angepasste Fälle waren rot, dazu einer aus der Prüfung
- [x] 3 · Bauen — gezielte Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — fünf Prüfer ohne Vorwissen, Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (22.871 Unit- und Oberflächen-Tests, 8.601 DB-Tests), Browser-Tests grün (sieben Dateien, samt axe hell und dunkel), `pnpm audit --prod` ohne Fund; geänderte Oberflächen-Dateien zu 99 % der Zeilen abgedeckt
- [x] 6 · Vorführen und Sichern — von Sirat am 2026-12-29 ohne eigene Vorführung abgeschlossen; Jarvis hat sie am 2026-12-28 im Browser durchgespielt; nicht geprüft: echtes Tablet, Vorleser

## Braucht von Sirat

Vorführung bestätigen.

## Ergebnis

**Entstanden**

- Das Feld fragt beim Absenden den Server (`use-device-code-check.ts`, `DeviceScreens.tsx`). Falsch oder zu viele Versuche: Satz am Feld, nichts gespeichert. Ohne Antwort: speichern wie bisher, die Bereichswahl zeigt „Geräte-Code gespeichert, aber noch nicht geprüft.“
- Ein neuer Code aus einem Link ersetzt einen gespeicherten nur, wenn der Server ihn bestätigt; ohne Antwort bleibt der alte.
- Lehnt der Server einen Code ab, löscht das Tablet nur diesen. Hat ein zweiter Tab inzwischen einen neuen gespeichert, bleibt der.
- „Nicht als Annahme-Gerät eingerichtet“ hat den Knopf „Tablet einrichten“.
- Löschmeldung: Der sichtbare Satz stand schon da; ergänzt ist die Ansage für Vorleser. Suche und Löschen zu einer Rufnummer treffen im Kern dieselben Bestellungen, dort war nichts zu ändern.
- „Inhaber“ steht in Kopf und Profil nur einmal; „die PIN“ auch in den Demo-Texten und im Prototyp.

**Befunde der Prüfer**

- Behoben: Die Ansage-Regionen am Feld stehen jetzt von Anfang an, damit Vorleser den Wechsel sicher melden.
- Gelassen: Beim Fehler spricht der Alarm und der Fokus geht ins Feld; ein Vorleser kann den Satz doppelt lesen. So verlangt es der Skill `fluvo-accessibility`, andere Formulare machen es ebenso.
- Gelassen: Kopf und Profil erkennen das Wort „Inhaber“ verschieden streng; im Profil stehen Name und Rolle in eigenen Zeilen.

**Offen**

- Nicht geprüft: echtes Tablet, Vorleser (NVDA, TalkBack).
- Nicht gemessen: die Abdeckung des ganzen Repos. `pnpm check:throwaway` erlaubt `test:coverage` nicht, und im Arbeitsordner fehlt die Umgebungsdatei. Der Kern ist unverändert.
- Ein Code aus einem Einrichtungslink auf einem Tablet ohne gespeicherten Code wird wie bisher erst beim Anmelden geprüft; von dort führt jetzt der Knopf zurück.
- QR-Code statt kürzerem Code: von Sirat entschieden am 2026-12-27, Folgepaket [AP-301](AP-301-tablet-per-qr-code-einrichten.md).
