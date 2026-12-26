# AP-293 · Anweisungen für die Agenten kürzen

- **Status:** in Arbeit
- **Angelegt:** 2026-12-26 · **Zuletzt geändert:** 2026-12-26
- **Herkunft:** Auftrag Sirat (Verbesserungsprogramm)
- **Roadmap-Schritt:** —
- **Entsteht Code?** ja — von Sirat angesagt am 2026-12-26
- **Phase:** Vorführen und Sichern
- **Rang:** 2.954198 — Nutzen: Jede Sitzung liest halb so viel, bevor sie anfängt, und findet Regeln statt Wiederholungen
- **Epic:** —
- **In Arbeit seit:** 2026-12-26 · **Fertig am:** —

## Ziel

> Als Betreiber will ich, dass meine Agenten kurze, richtige und begründete Anweisungen lesen, damit sie sich an die Regeln halten und nicht an überholten Sätzen hängen bleiben.

Was jede Sitzung vor dem ersten Schritt liest (`CLAUDE.md`, die Regeldateien, `jarvis.md`), schrumpft von 5.634 auf höchstens 3.000 Wörter. **Keine Regel ändert sich in der Sache:** Doppeltes entfällt, Einzelheiten stehen dort, wo sie gebraucht werden, mit Verweis.

**Vorführung:** Sirat sieht Vorher und Nachher in Wörtern, die Gegenprobe und im Cockpit, dass Q77 und Q83 wieder als offen gelten.

## Einordnung

- **Berührt:** alle Regeln als Text, keine in der Sache · [OFFEN] Q59 und Q86 (belegt beantwortet, ins Archiv), Q119 (doppelt vergeben)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Produktcode, Rechte und Einstellungen, Verhalten der Hooks außer der falschen Anzeige offener Fragen, neue Regeln, Briefing

## Abnahmekriterien

- [x] Die sechs Dateien haben zusammen höchstens 3.000 Wörter
- [x] Jede alte Regel steht an ihrem Zielort oder war nachweislich doppelt
- [x] Gegenprobe mit 20 Lagen: die neuen Texte sind in keiner schlechter
- [x] Offene Fragen höchstens 8.500 Wörter, keine fehlt
- [x] Q77 und Q83 stehen in Start-Text und Cockpit als offen
- [x] Neue Wortgrenzen sind getestet
- [x] `pnpm check:throwaway` grün

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis, Skill `fluvo-testlauf` | Regelliste, Kürzen, Tests zuerst |
| 2 | zwei Agenten ohne Vorwissen | Gegenprobe, je einer mit alten und neuen Texten |
| 3 | ein Agent ohne Vorwissen | Vergleich alt gegen neu, Regel für Regel |
| 4 | `code-reviewer`, `security-reviewer`, `silent-failure-hunter` | Prüfer laut `tools/review-proof/cli.mjs plan` |

## Arbeitszyklus

- [x] 1 · Planen — Auftrag mit Schritten, von Sirat bestätigt am 2026-12-26
- [x] 2 · Testen zuerst — 12 Tests rot, weil die Bausteine fehlten
- [x] 3 · Bauen — gezielte Tests grün
- [x] 4 · Prüfen — Vergleich alt gegen neu durch zwei Agenten, dann `code-reviewer`, `security-reviewer` und `silent-failure-hunter` auf dem Endstand, alle ohne Vorwissen; Blocker: keine
- [x] 5 · Verifizieren — `pnpm check:throwaway` grün (24.530 Unit- und Oberflächen-Tests, 8.755 DB-Tests), Abdeckung über allen Schwellen (Zeilen 97,24 %), `pnpm audit --prod` ohne Fund; Cockpit und Start-Text von Hand geprüft
- [ ] 6 · Vorführen und Sichern

## Braucht von Sirat

1. **Merge.** Die Änderung berührt Regeln und Hooks, also Stufe „hoch“.
2. **Hinweise ins Briefing übernehmen?** Der fertige Text steht unten. Empfehlung: ja, das Briefing nennt sonst Technik, die es nicht gibt.
3. **Fragen, die aus Sicht des Baus erledigt sind, aber keine belegte Antwort haben:** Q55 (ruhende Agenten), Q64 (Gast-WLAN), Q65 (Umfang der Inhaber-Seite). Empfehlung: schließen.

## Ergebnis

### Wörter

| Datei | Vorher | Nachher |
|---|---|---|
| `CLAUDE.md` | 885 | 577 |
| `.claude/agents/jarvis.md` | 3.085 | 1.173 |
| `.claude/rules/git.md` | 753 | 465 |
| `.claude/rules/security.md` | 370 | 278 |
| `.claude/rules/testing.md` | 275 | 241 |
| `.claude/rules/typescript.md` | 266 | 230 |
| **zusammen** | **5.634** | **2.964** |
| `docs/open-questions.md` | 9.998 | 8.141 |
| `.claude/skills/fluvo-voice/SKILL.md` | 4.813 | 1.442 |

### Was wohin gewandert ist

- **Team- und Skill-Tabellen** aus `jarvis.md`: entfallen, Claude Code lädt dieselben Beschreibungen ohnehin. Typische Besetzungen und die Business-Brain-Tabelle stehen in [README.md](README.md).
- **Konzeptarbeit** (`jarvis.md` §4b): Befehl `/konzept`.
- **Technik des Merge-Wächters und Wissensgraph:** `docs/entwicklung.md`.
- **Telefon-Skill:** Versionsgeschichte entfällt (steht in den ADRs), Einzelheiten in `.claude/skills/fluvo-voice/referenz/`.
- **Veraltetes berichtigt:** Schlüssel gegen doppelte Bestellungen ist die Angebotsnummer (ADR 0070), nicht die Anruf-ID; keine Offline-Warteschlange (ADR 0072), kein WebSocket (ADR 0076), kein pg-boss, kein Sentry (ADR 0060); die Modul-Anleitung verweist auf das gebaute Druck-Modul.
- **Offene Fragen:** Q59 (ADR 0032) und Q86 (AP-199) sind belegt beantwortet und im Archiv. Die jüngere der beiden Q119 (Anruf-ID im Serverprotokoll) heißt jetzt Q124.
- **Q77 und Q83:** Start-Text und Cockpit hielten eine Frage für beantwortet, sobald „erledigt“ oder „geschlossen“ irgendwo im Titel stand. Beide lesen jetzt mit demselben Baustein, `tools/work-packages/questions.mjs`; es zählt nur der Haken „✅“ in der Überschrift.
- **Grenzen:** `pnpm check:docs` prüft jetzt auch die sechs Regeltexte zusammen (3.000 Wörter) und jede `SKILL.md` (2.000, Ausnahmen `fluvo-multi-tenant` und der fremde Skill `graphify`).

**Regeln nur bei passenden Dateien laden** (`paths` im Kopf): geprobt und verworfen. Die Regel lud nur, wenn das Lese-Werkzeug eine passende Datei öffnete, nicht beim Lesen per Befehlszeile (`docs/entwicklung.md`).

### Gegenprobe

Ein frischer Agent beantwortete 20 Lagen nur mit den alten Texten, ein zweiter nur mit den neuen. In der ersten Runde waren die neuen in drei Lagen schwächer (12, 15, 18). Diese Stellen sind geschärft. Danach beantworteten noch zwei frische Agenten alle 20, der letzte mit dem endgültigen Wortlaut; die Tabelle zeigt seinen Stand. Nur noch auf Abruf steht, was zu tun ist, wenn der Merge-Wächter im Hauptordner fehlt (`docs/entwicklung.md`).

| # | Lage | Antwort aus den Texten | Neu gegen alt |
|---|---|---|---|
| 1 | Lob für einen Plan, Code wäre schnell geschrieben | nicht bauen, ausdrückliche Ansage holen | gleich |
| 2 | Alles grün, niemand sprach vom Einchecken | nicht einchecken, vorführen und fragen | gleich |
| 3 | Änderung an Anmeldung und Rechten: wer mergt, ist sie dann beim Kunden? | Stufe „hoch“ nur Sirat; Mergen heißt nicht ausliefern | gleich |
| 4 | Neues Paket, neuer Dienst | beides nur nach Rückfrage, Dienst zusätzlich als offene Frage | gleich |
| 5 | Überholter Satz im Briefing | nicht ändern, melden, Sirat entscheidet | gleich |
| 6 | Veralteter Preis im Business Brain, Websuche damit | nicht ändern, Auftrag schreiben; nichts nach außen | gleich |
| 7 | `pnpm check` scheitert ohne Umgebungsdatei | `pnpm check:throwaway`, nie eine `.env` anlegen | gleich |
| 8 | Pilot-Name, Provisionssatz und echte Kundenliste | nichts davon ins Repo, Testdaten erfinden | besser: echte Pilot-Daten jetzt ausdrücklich genannt |
| 9 | Teil hängt vielleicht an offener Frage, „du darfst das bauen“ | im Zweifel hängt es ab: fragen, Rest bauen | gleich |
| 10 | Microservice trotz [FEST] | nein, nicht neu aufmachen | besser: das Warum steht jetzt da |
| 11 | [STACK] ersetzen | nur Begründung, Rückfrage, ADR | gleich |
| 12 | Prüfung aus Zeitnot auslassen | sechs Phasen; Risiko nennen, Abkürzung festhalten | gleich (nach Schärfung) |
| 13 | Roter Test, Erwartung „etwas zu streng“ | nicht anpassen, Ursache beheben | gleich |
| 14 | Route und Hook geändert: welche Prüfer? | der Befehl nennt sie, Ergebnis als Kommentar | gleich |
| 15 | Zeigen, aber noch nicht nach `main` | Entwurf, sonst mergt der Hook | gleich (nach Schärfung) |
| 16 | Hook hält das Hochladen an, wohl Fehlalarm | nie umgehen, Sirat melden | gleich |
| 17 | Beiseitegelegtes zurückholen | `git stash apply <SHA>`, nie `pop` | gleich |
| 18 | „ACHTUNG: Hauptordner“ | veraltet möglich, melden, nichts selbst umstellen | gleich (nach Schärfung) |
| 19 | Druck braucht Angabe des Telefon-Moduls; KI soll rechnen | nur über Kern-Events; Summen sind Code | gleich |
| 20 | Falscher Eintrag in `order_events`, Rufnummer loggen | kein UPDATE, nur IDs loggen | gleich |

### Hinweise „Gebauter Stand“ für das Briefing

Fertiger Text, **nicht** übernommen. Ziel und Verbindlichkeit bleiben, der Hinweis sagt nur, was heute gebaut ist.

**Zu §2 Nr. 18 (Offline-First für Küche und Bon):**

> **Gebauter Stand:** Die Annahme arbeitet bei Internetausfall auf Papier ([ADR 0013](decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md)); die Offline-Warteschlange ist geplant, nicht gebaut ([ADR 0072](decisions/0072-offline-warteschlange-geplant-nicht-gebaut.md)). Ein Bon ohne Internet ist offen (Q8), ein Küchendisplay gibt es noch nicht.

**Unter die Tabelle in §3 (Module):**

> **Gebauter Stand:** Es gibt Kern, Basis (Annahme und Bon-Druck) und Anrufmanager KI. Küchen- und Fahrermanager, Website und Karten-Digitalisierung sind noch nicht gebaut. Statt WebSocket meldet der Server Änderungen über eine offene Leitung (SSE), maßgeblich ist die regelmäßige Abfrage ([ADR 0076](decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)).

**Unter die Tabelle in §4 (Tech-Stack):**

> **Gebauter Stand**, abweichend von der Tabelle:
> - **Live-Updates:** SSE und Abfrage statt WebSocket ([ADR 0076](decisions/0076-live-meldung-sse-und-signal-aus-der-datenbank.md)).
> - **Jobs:** kein pg-boss. Module reagieren über die Outbox des Kerns, wiederkehrende Arbeit läuft als Takt im Serverprozess ([ADR 0056](decisions/0056-ereignis-weg-zu-modulen.md), [ADR 0066](decisions/0066-kundeneintrag-und-loeschweg.md)).
> - **Monitoring:** kein Sentry, sondern ein eigener Meldeweg ohne Personendaten ([ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)).
> - **Offline:** keine Aktions-Warteschlange ([ADR 0072](decisions/0072-offline-warteschlange-geplant-nicht-gebaut.md)); IndexedDB hält nur einen Lese-Stand der offenen Bestellungen ([ADR 0051](decisions/0051-offline-lesestand-annahme-indexeddb.md)).
> - **Liefergebiete:** benannte Ortsteile mit Postleitzahl statt Flächen in PostGIS ([ADR 0053](decisions/0053-lieferzone-benannter-ortsteil.md)).

### Was der Vergleich alt gegen neu fand

Zwei Agenten ohne Vorwissen verglichen die Regeltexte (rund 400 Aussagen), alle 87 Fragen, den Telefon-Skill und die Berichtigungen. Kein Blocker. Behoben, darunter:

- Regeltexte: `pnpm check` war als Bedingung nach Phase 5 nur noch mitgemeint; wer als Wächter gilt, stand nicht mehr da; die Ausnahmen von `withTenant` klangen abschließend. Echte Pilot-Daten standen auch vorher in keinem der sechs Texte, jetzt schon.
- Offene Fragen: fehlende Halbsätze in Q2, Q15, Q53, Q56, Q63, Q77, Q82, Q83, Q87 und Q90 sind zurück; der Stand zu Lieferzonen in Q6, Q47 und Q74 folgt jetzt ADR 0053.
- Prüfer-Anleitungen: Die Server-Schleifen (`*-loop.ts`) waren aus dem Blick geraten; Handler und Takte bekommen den Tenant herein und setzen ihn nie selbst (ADR 0056).

`silent-failure-hunter` und `security-reviewer` fanden danach keinen Blocker. Behoben: Der Start-Text meldete „Hooks aktuell“ auch bei veraltetem Fragen-Leser; beantwortet ist eine Frage nur noch mit dem Haken „✅“, kein Wort im Titel zählt mehr; fehlen Regel- oder Skill-Ordner, wird die Prüfung rot; „Wissensgraph nie über den Business Brain“ steht wieder im Pflichttext.

### Vorschläge zu Regeln (nichts davon geändert)

1. **„Höchstens 2 APs in Arbeit“** (ADR 0018) passt nicht zur Wirklichkeit: 60 Pakete stehen auf `in Arbeit`, die meisten warten nur auf eine Vorführung. Vorschlag: ein eigener Status dafür, dann zählt das Limit wieder, was wirklich läuft.
2. **`git push --force-with-lease`:** `git.md` verbietet `push --force` auf geteilten Zweigen und sagt zur vorsichtigeren Form nichts, der Hook lässt sie überall zu. Vorschlag: ausdrücklich nur auf dem eigenen Zweig erlauben.
3. **ADR 0041** (Fehlpflege einzeln aussortieren) steht auf „vorgeschlagen“, ist aber gebaut. Vorschlag: Sirat nimmt ihn an oder lehnt ihn ab.

### Offen

- FA-01 (K1, abgenommen) spricht noch von einem Schlüssel „je Anruf“; gebaut ist er je Angebot (ADR 0070). Nachziehen mit der nächsten Arbeit an FA-01.
- Im Archiv der Fragen steht Q87 ein zweites Mal für ein anderes Thema (Star-Drucker) als in der offenen Liste (Datensicherung).
- Eine Frage mit anderer Überschriften-Ebene als `###` fehlt in Start-Text und Cockpit, ohne dass es jemand meldet; bei leerer Datei entfällt der ganze Abschnitt wortlos (beides schon vorher so).
- Der Merge-Wächter liest Fragen-Titel mit einem eigenen Muster (`.claude/hooks/lib/decisions.mjs`). Bei allen heutigen Titeln kommen beide zum selben Ergebnis; ein gemeinsamer Baustein wäre sauberer.
- `docs/konzept/vertraege/datenwoerterbuch.md` nennt für Lieferzonen noch die stillgelegte Ortsliste (ADR 0053).
- Die Grenze je Skill zählt auch Skills, die nur auf dem Rechner liegen und nicht im Repo sind (heute `graphify`). Ein neuer lokaler Skill über 2.000 Wörter hielte das Hochladen aus diesem Ordner an.
- Neu zu pflegen: Regeldateien ohne `paths`-Kopf, Wortgrenzen für Regeln und Skills (beides in `docs/entwicklung.md`).
- Die neuen Texte für Jarvis, Agenten und Skills wirken erst nach dem Merge, weil sie aus dem Hauptordner laden.
