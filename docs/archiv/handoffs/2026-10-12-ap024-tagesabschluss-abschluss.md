# Übergabe 2026-10-12 · AP-024 abgeschlossen und gemerged · AP-025 WhatsApp-Klärung (pausiert) · K0 Architekturbild abgenommen

Sitzung: Jarvis mit Sirat · Zweig `feat/ap-024-business-day-closing` · Vorgänger: [2026-10-08-ap023-bestellung-aendern.md](2026-10-08-ap023-bestellung-aendern.md)

Drei Teile: (1) AP-024 Phase 6 — Vorführung, Commit, Doku, Merge nach `main`; (2) AP-025 WhatsApp-Klär-AP mit ADR-0024-Entwurf, dann auf Sirats Ansage pausiert; (3) K0 Architekturbild in einer Runde durchgegangen und abgenommen. Alles committet und gepusht (`a6b8d19`, `b6e6bed`).

## Erledigt

**Geprüft (von Jarvis selbst: Befehle ausgeführt, Dateien gelesen)**

- **Vorführung AP-024:** Sirat hat `pnpm demo:ap024` am 2026-10-12 bestätigt (zwei Mitarbeiter-Abschlüsse, Tagesabschluss erst abgelehnt wegen offener fälliger Bestellung, dann gelungen, Storno nach Tagesabschluss abgelehnt).
- **Prüfstand vor dem Commit erneut gelaufen:** `pnpm typecheck` 0 Fehler · `pnpm depcruise` 0 Verstöße (268 Module) · `pnpm test` 530/530 · `pnpm test:db` 447/447 · Diff auf Geheimnisse gescannt (keine).
- **AP-024 auf `fertig (geprüft)`**, Fertig am 2026-10-12, Phase 6 abgehakt.
- **Commit Code** `936dcd0` auf `feat/ap-024-business-day-closing` (Sirats Ansage „weiter mit committen"): `package.json` + alles unter `packages/` — Migration `0007_useful_groot`, Tabellen `staff_shifts`/`order_collections`/`cash_settlements`/`cash_settlement_confirmations`, Kern-Befehle `beginShift`/`recordCollection`/`settleShift`/`confirmSettlement`/`closeBusinessDay`, Leseabfragen, Advisory-Lock, abgeleiteter Zahlungsstand in `cancelOrder`/`amendOrder`, Demo, 19 Testdateien.
- **Doku-Commit `a6b8d19`**, Zweig gepusht, **`main` per Fast-Forward auf `a6b8d19`** und gepusht (Sirats Ansage).
- **AP-025 WhatsApp-Klär-AP** angelegt (Rang 3, kein Code): `architect` hat das Vault-Konzept `modules/whatsapp` gegen den gebauten Kern abgeglichen → **ADR 0024 (Entwurf, `vorgeschlagen`)** mit Abgleichstabelle, Regelprüfung [FEST] 1–10, Entscheidungsvorlage (5 Vault-Fragen + a–e), 7 Scheiben, kritischer Pfad, Qn-Kandidaten Q51–Q67 (nicht eingetragen), Aufträge an den Business Brain. Gegenlesen `security-reviewer` (2 Blocker, 4 Sollte) und `compliance-guard` (3 Blocker, 4 Sollte) — alle eingearbeitet, von Jarvis nachgelesen. Kernbefunde: Konzept ruft `createOrder` mit Feldern auf, die es nicht gibt (`tenant_id`, `customer`, `payment`); `priceQuote` und die KI-Werkzeugschicht fehlen (auch für Voice); eine WhatsApp-Nummer je Restaurant ist Pflicht für die Mandantentrennung; alle `wa_*`-Tabellen gehören ins Lösch-/Auskunftskonzept; Gesundheitsdaten im Text-Bot sind eine offene Rechtsfrage. **Pausiert auf Sirats Ansage** (Status `freigegeben`), Entscheidungen a–d offen; 6 von 7 Abnahmekriterien erfüllt.
- **K0 Architekturbild** in einer Runde mit Sirat durchgegangen: `requirements-engineer` hat es auf Kern-Stand AP-024 nachgezogen (ADR 0015–0023, Druckweg nach FA-06 „Quittierung am Tablet → Bon", Druckgerät offen bis AP-002, Telefonie-Kante „Nummer kommt an"); `architect` gegengelesen (2 Blocker behoben: falsche Aussage „TSE-/Zahlungs-/Fahrer-Tabellen schon angelegt", Entitlements als gebaut; Kostenampel-Zahlen von Sirat als nicht vertraulich bestätigt). **Abgenommen (Sirat, 2026-10-12)** → Roadmap Schritt 0 **fertig**, 4 von 12 Konzept-Artefakten abgenommen.
- **AP-001 Teilergebnis** (Angabe Sirat): die Anrufernummer kommt an → Q1 im Kern beantwortet; Klingeldauer/„besetzt"/Netzbetreiber offen, AP bleibt `freigegeben`.
- **Doku-Commit `b6e6bed`** auf `main`, gepusht (Sirats Ansage).

**Ungeprüft (nur per Agentenbericht; Jarvis liest den Diff vor dem Doku-Commit)**

- `doc-updater`: AP-024-Ergebnis und Abnahmekriterien, `docs/arbeitspakete/README.md`, `docs/roadmap.md` (Schritt 1, beide Zeilen), `docs/open-questions.md` (Q2, Q11, Q40, ggf. neue K6-Frage „createOrder nach Tagesabschluss"), K5-Nachtrag zu `order_collections`, Skill `fluvo-fiscal`.
- `code-erklaerer`: `docs/code-uebersicht.md` um Schichten, Kassieren, Abschluss, Tagesabschluss ergänzt.
- Fließtext des ADR-0024-Entwurfs (221 Zeilen) nur in Struktur, §3 und Wächter-Befunden gelesen, nicht Satz für Satz.
- Abend-Nachzug `doc-updater` (R1-Zeile, neue Frage Kontoinhaberschaft, Q9-Vermerk) — nur per Agentenbericht.

## Entscheidungen

| Entscheidung | Quelle | ADR |
|---|---|---|
| K0 Architekturbild abgenommen; Kostenampel-Zahlen (€/Min) im Repo gelten als nicht vertraulich | Sirat 2026-10-12 | — (Konzeptabnahme) |
| Sirat meldet ein eigenes Gewerbe an; Meta-/Twilio-Konten laufen auf fluvo, nicht auf den Piloten; für Tests nie die bestehende WhatsApp-Nummer des Piloten | Sirat 2026-10-12 | fließt in ADR 0024 (V5) bei Wiederaufnahme |
| WhatsApp-Thema vorerst geparkt (AP-025 pausiert, Entscheidungen a–d offen) | Sirat 2026-10-12 | ADR 0024 bleibt Entwurf |
| Grundlage von AP-024 bleibt ADR 0023 (append-only Kassenfakten, Zahlungsstand aus dem Kassen-Fakt abgeleitet, Advisory-Lock je Tenant+Geschäftstag, Schicht gehört zum Geschäftstag ihres Beginns, Schicht ohne Login) | Sirat 2026-10-08 | 0023 |

## Geänderte Dateien (die wichtigsten)

- Code (Commit `936dcd0`): `packages/core/src/{begin-shift,record-collection,settle-shift,confirm-settlement,close-business-day,business-day-reads,settlement-rules,shift-business-date,closing-lock,collection-fact}.ts`, angepasst `cancel-order.ts`/`amend-order.ts`/`cancel-right.ts`/`amend-right.ts`/`order-state-write.ts`; `packages/schemas/src/{shift,business-date,record-collection,settle-shift,confirm-settlement,close-business-day,business-day-reads}.ts`; `packages/db/src/schema/{staff-shifts,order-collections,cash-settlements,cash-settlement-confirmations}.ts`, `packages/db/migrations/0007_useful_groot.sql` (+meta); `packages/db/demo/ap024.ts`; 19 neue Testdateien, 23 angepasste.
- Doku Nachmittag (Commit `b6e6bed`): `docs/arbeitspakete/AP-025-whatsapp-klaerung.md` (neu), `docs/decisions/0024-whatsapp-bestellkanal.md` (neu, Entwurf), `docs/konzept/modelle/architektur.md`, `docs/konzept/README.md`, `docs/roadmap.md`, `docs/open-questions.md` (Q1), `docs/arbeitspakete/AP-001-*.md`, `README.md`.
- Doku Vormittag (Commit `a6b8d19`): `docs/arbeitspakete/AP-024-*.md`, `README.md`, `docs/decisions/0023-*.md` (neu, bisher nicht eingecheckt), `docs/roadmap.md`, `docs/open-questions.md`, `docs/code-uebersicht.md`, `.claude/skills/fluvo-fiscal/SKILL.md`, diese Notiz, `_journal.md`.

## Offen / blockiert

- **AP-025 pausiert:** Entscheidungen a (Briefing jetzt/später), b (Voice vor WhatsApp?), c (Meta-Strecke parallel), d (Verortung `LlmProvider`) und V3/V4 offen; ADR 0024 bleibt Entwurf. Wiederaufnahme, wenn Sirat entscheidet — Vorlage ist fertig.
- **Druckgerät des Piloten** (AP-002): Android-Handgerät mit 58-mm-Drucker statt Star CloudPRNT — kippt den [STACK]-Druckweg; K0 zeichnet den Druckweg offen.
- **Rollenbindung** (Sollte aus `security-reviewer`): `beginShift`/`recordCollection`/`settleShift` haben im Kern keine Rollenprüfung — „wer darf kassieren" muss die HTTP-/Geräte-Grenze erzwingen (Q11/Q40). Inhaber-Gates für `confirmSettlement`/`closeBusinessDay` sind da.
- **Steuerberaterin** für Q2/S1–S3 (der Pilot hat keine) — blockiert den Bau nicht, aber den Pilotstart.
- **Pilot-Feedback fällig** (ADR 0018: nach 2–3 Code-Scheiben): seit AP-021 sind drei weitere Scheiben fertig (AP-022/023/024), ohne dass der Pilot einen Stand gesehen hat. Sirats Haltung vom 2026-10-07: „kein Pilot-Stand ohne UI". Das spricht dafür, als Nächstes eine erste Oberfläche oder zumindest die HTTP-Grenze zu bauen.

## Nächster Schritt

1. Alles ist committet und gepusht; `main` = `b6e6bed`. Beide Arbeitsplätze frei (0 von 2).
2. Sirat hat die Richtung noch nicht gewählt. Vorschlag von Jarvis: **Klär-Platz = K9-Ausschnitt „Rollen und Rechte"** (Gespräch mit Sirat, 1–2 Runden; schließt Q11/Q40 aus AP-024), **danach Bau-Platz = AP „HTTP-Grenze mit Rollenbindung"** (Fastify, `withTenant`-Middleware, Geräte-/PIN-Login; Plan durch `planner`, Code erst nach Sirats Freigabe). Alternative: K10 Wireframe Annahme-Tablet — Sirats heutige Aussage „Bestellung am Tablet bestätigen → Bon" fließt dort ein. Kandidaten im Überblick für die nächste Scheibe, Rang offen: (a) **HTTP-Grenze mit Rollenbindung** (Fastify, `withTenant`-Middleware, Zwei-Tenant-Route-Tests; schließt den `security-reviewer`-Rest und Q40), (b) **Fahrer-Zuweisung und Fahrer-Kassensturz** (FA-17/FA-18, fehlt im Kern), (c) **WhatsApp-Klär-AP** (`architect` gleicht Vault-Konzept gegen Kern ab), (d) **erste Oberfläche Annahme-Tablet** (Voraussetzung für Pilot-Feedback, braucht (a)). Jarvis legt die APs mit Story-Satz und Rang an, Sirat wählt; Code nur auf Ansage je AP.
3. Einstieg für einen Agenten ohne Vorwissen: `docs/roadmap.md` Schritt 1, `docs/arbeitspakete/README.md` (oben = nächster Rang), `docs/code-uebersicht.md`, Kern-Befehle unter `packages/core/src/`, Tests mit `pnpm test` und `pnpm test:db` (braucht lokales PostgreSQL, siehe `packages/db/test/global-setup.db.ts`).

## Retrospektive (ADR 0018)

- **Gut:** AP-024 ließ sich dank sauberer Phasen-Doku in einer Stunde abschließen. K0 in **einer** Runde abgenommen (Zeitbox 3 klar unterschritten) — weil `requirements-engineer` und `architect` Nachzug und Gegenlesen übernahmen und Sirat nur vier Fragen beantworten musste. WIP-Limit eingehalten: nie mehr als 1 von 2 (AP-024 → AP-025 → K0 nacheinander, jedes sauber übergeben).
- **Gebremst:** Vier Tage uncommitteter Code vor der Vorführung. AP-025 wurde vollständig erarbeitet (3 Agenten, 2 Gegenlese-Runden) und dann geparkt — der Aufwand ist nicht verloren, aber die Frage „willst du das jetzt entscheiden?" hätte vor dem Abgleich kommen sollen. Drei Code-Scheiben ohne Pilot-Feedback.
- **Ändern (Vorschlag, kein ADR nötig):** Bei Klär-APs zuerst in einem Satz klären, ob Sirat die Entscheidung *jetzt* treffen will — sonst nur die Vorlage auf Rang setzen, nicht ausarbeiten. Außerdem: Nach grünem Phase 5 den Code-Commit auf dem Feature-Zweig sofort anbieten, auch wenn die Vorführung noch aussteht — Commit ≠ Merge, die Vorführung bleibt das Tor zu `fertig (geprüft)`. Zweiter Vorschlag an Sirat: nächste Scheibe so wählen, dass ein zeigbarer Stand entsteht (HTTP-Grenze → Tablet-Ansicht), damit die Pilot-Feedback-Regel wieder greift.
