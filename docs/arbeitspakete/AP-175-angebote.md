# AP-175 · Angebote: Tagespreise und Kombi-Angebote

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-11-17 · **Zuletzt geändert:** 2026-11-20
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-17 und 2026-11-18 (alle Scheiben, je Scheibe nach Planfreigabe)
- **Phase:** —
- **Rang:** 2.9399 — Notwendigkeit: ohne Angebote rechnet die Annahme an Angebotstagen falsche Preise; heute nur über „Gesamtpreis von Hand“
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** 2026-11-20

## Ziel

> Als Inhaber will ich Angebote mit Tagen, Gerichten und Preis selbst anlegen, damit die Annahme sie automatisch richtig berechnet und passende Kombis vorschlägt.

Ein Angebot hat einen Namen, eine Geltung (jeden Tag, bestimmte Wochentage, Sonntag/Feiertag), ausgewählte Gerichte und einen Preis. Zwei Arten: **Tagespreis** (fester Preis je Gericht einer Gruppe, vom Server automatisch gerechnet) und **Kombi** (mehrere Gerichte zu einem Gesamtpreis, in der Annahme vorgeschlagen oder direkt gewählt).

**Vorführung:** Sirat legt im Inhaber-Bereich ein Angebot an und sieht in der Annahme am passenden Tag den Angebotspreis auf Bestellzettel und Bon.

## Einordnung

- **Berührt:** [FEST] Regel 3 (ein Eingang), Regel 5 (Preise sind Code), Regel 9 (eine Speisekarte) — Angebote liegen deshalb im Kern, nicht in einem Modul; ADR 0022 (eingefrorene Zeilen), ADR 0048 (Gesamtpreis von Hand bleibt). Neue Fragen: Feiertage (woher), Steueraufteilung bei Kombis.
- **Business Brain:** kein Bezug geprüft; Angebote stehen nicht im Briefing — `architect` liest gegen (ADR-Entwurf 0065).
- **Nicht Teil dieses Pakets:** Gutscheine, Rabatt in Prozent, Kundenkarten, Angebote im Voice-Prompt (folgt mit dem KI-Modul über denselben Kern-Weg).

## Festgelegt von Sirat (2026-11-17)

- Es zählt der Tag, an dem das Essen rausgeht (Vorbestellung: Tag der Wunschzeit), gerechnet als Betriebstag: 00:30 Uhr nach einem Samstagabend ist noch Samstag.
- Geltung einstellbar: jeden Tag, einzelne Wochentage, Sonntag/Feiertag.
- Tagespreis rechnet automatisch; Kombi wird in der Annahme vorgeschlagen.
- Feiertage trägt der Inhaber selbst als Datum ein; keine Liste je Bundesland im Code.
- 2026-11-18: Der Inhaber wählt je Angebot, ob es für alle Größen eines Gerichts gilt oder nur für bestimmte.
- 2026-11-18: Bei Kombis wählt der Inhaber, welche Beläge zum Angebot gehören.
- 2026-11-18: Sirat: Die Steuerberaterin hat die Darstellung des Tagespreises bestätigt (mündlich über Sirat, schriftlich ausstehend). Die Aufteilung des Kombi-Preises (Q91, zweiter Teil) ist weiter offen. Sirat am selben Tag: Fragen an die Steuerberaterin vorerst zurückstellen — gebaut wird so, dass beide Antworten möglich bleiben.
- 2026-11-18: Code für alle weiteren Scheiben angesagt („mach die anderen Scheiben auch“), ohne Freigabe je Scheibe („weiter gehts ohne meine freigabe bauen“). Vorführung je Paket und Mergen bleiben bei Sirat.

## Bauannahmen (von Sirat nicht widersprochen, noch nicht ausdrücklich bestätigt)

- Extras kommen beim Tagespreis normal obendrauf.
- Angebote gelten für alle Bestellarten, je Angebot einschränkbar.
- Treffen mehrere Angebote zu, gewinnt der günstigere Preis.
- Gebuchte Positionen behalten ihren Preis bei späterer Änderung.

## Scheiben

| # | AP | Inhalt | Status |
|---|---|---|---|
| S1 | [AP-176](AP-176-angebote-tagespreis-kern.md) | Kern: Tagespreis (Tabellen, Preisregel, eingefrorener Angebotsname) | fertig (geprüft) |
| S2a | [AP-178](AP-178-angebote-pflegen.md) | Inhaber: Entwurf im Prototyp, Kern-Befehle, Routen | fertig (geprüft) |
| S2b | [AP-179](AP-179-angebote-oberflaeche.md) | Inhaber: Seite „Angebote“ in der App | fertig (geprüft) |
| S3 | [AP-180](AP-180-angebot-an-der-position.md) | Annahme: Angebot an der Position in Bestellzettel, Detail, Bon, Notbetrieb | fertig (geprüft) |
| S4 | [AP-182](AP-182-kombi-kern.md) | Kern: Kombi-Angebote (Bestandteile, Gesamtpreis, inklusive Beläge) | fertig (geprüft) |
| S5 | [AP-183](AP-183-kombi-inhaber.md) | Inhaber: Kombi anlegen | fertig (geprüft) |
| S6 | [AP-184](AP-184-kombi-annahme.md) | Annahme: Kombi vorschlagen und direkt wählen | fertig (geprüft) |
| S7 | [AP-181](AP-181-angebote-feiertage.md) | Feiertage als Geltung: Inhaber pflegt die Tage | fertig (geprüft) |

## Mitzunehmen in S2 (aus der Prüfung von AP-176)

- Schreibrechte der Laufzeitrolle auf `offers` und `offer_items` kommen mit den Befehlen; dann wieder testen: genau die erlaubten Spalten änderbar, Art/Auswahl/Tenant nicht, Policy greift beim Einfügen unter fremdem Tenant.
- Der Kern prüft: Größe gehört zur Kategorie, Rolle der Zeile passt zum Modus (`include` nur Liste, `exclude` nur Kategorie), Ausnahme liegt in der Kategorie des Angebots, Überlappung „jede Größe“ und „Größe X“ je Gericht.
- Wochentage und Bestellarten sortiert schreiben; Bestellarten stehen fest im CHECK (neue Art = neue Migration).
- Namen: Datenbank (`btrim`) und Schema (`/\S/`) prüfen „leer“ leicht verschieden; die Befehle schneiden Namen zu und gleichen das an. Hinweistext auf der Inhaber-Seite: keine Kundennamen in Angebotsnamen (stehen auf jedem Bon).
- Ein Angebot, das die Prüfung beim Laden nicht besteht, wirkt nicht und hinterlässt keine Spur (der Kern hat keinen Logger): in der Inhaber-Liste als „unvollständig“ zeigen, nach dem Muster der Karte.
- `MenuItemVariantSchema` an das Größenmodell angleichen (ADR 0054); bis dahin leiht die Rechenregel die Größe vom Angebotseintrag.
- S3: Die Annahme schickt unveränderte Positionen beim Ändern immer als Übernahme, nie als volle Position — sonst verlieren sie ein inzwischen ausgeschaltetes Angebot.
- S3: Vorschau, Bestelldetail, Notbetrieb-Stand und Bon lesen den Angebotsstand als Pflichtfeld (ADR 0065 Punkt 4).
- S4: `unit < list` und `offer_id` auf der Zeile für Kombi-Bestandteile neu bewerten.
- S7: „nur am Feiertag“ braucht eine Lockerung von `offers_weekdays_ck` (heute mindestens ein Wochentag).

## Folgen außerhalb des Epics (aus den Prüfungen von AP-178)

- Gleichzeitig doppelt benutzter Idempotenz-Schlüssel: Die Angebots-Routen melden ihn als Konflikt (409, wiederholbar). Karten-, Zonen- und Bestell-Routen antworten in diesem Fall weiter mit einem Serverfehler; die Offline-Warteschlange der App würde dort endlos wiederholen. Eigenes kleines Paket, Ansage steht aus.
- Speicher des typbewussten Lint: Reserve unter der CI-Grenze nach dem Umbau der Wurzel-tsconfig rund 12–18 %. Für dauerhaft mehr Luft braucht es weniger, gemeinsame tsconfigs je Typumgebung. Eigenes kleines Paket, Ansage steht aus.
- Die Speisekarte warnt beim Entfernen einer Größe, Kategorie oder eines Gerichts nicht, dass ein Angebot daran hängt; das Angebot erscheint danach als „unvollständig“.

## Braucht von Sirat

- **Steuer bei Kombis (Q91, zweiter Teil):** Aufteilung des Gesamtpreises nach Normalpreisen — schriftliche Bestätigung der Steuerberaterin; gebaut ist die Aufteilung austauschbar.
- **Q92 (Anwalt):** ausdrücklich gewählte Kombi, die teurer ist als mit Tagespreis — zulässig?

## Ergebnis

Alle Scheiben gebaut, gemergt und von Sirat vorgeführt bestätigt (zuletzt S5 und S6 am 2026-11-20). Tagespreise, Feiertage und Kombis rechnet der Server; Inhaber pflegt sie selbst, die Annahme sieht und wählt sie. Offen bleiben die Steuer-Aufteilung bei Kombis (Q91, zweiter Teil), die teurer gewählte Kombi (Q92) und die drei Folgen außerhalb des Epics.
