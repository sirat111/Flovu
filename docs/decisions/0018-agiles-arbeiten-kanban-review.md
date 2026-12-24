# 0018 · Agiles Arbeiten — Kanban mit Vorführung, kleinen Scheiben und Retrospektive

- **Status:** entschieden (Sirat, im Gespräch) — Änderung der Arbeitsweise; ergänzt ADR [0004](0004-arbeitszyklus.md) (Arbeitszyklus) und ADR [0014](0014-vorgehen-durchstich-spur.md) (Durchstich-Spur), hebt keine davon auf
- **Datum:** 2026-10-06
- **Stufe:** [ENTSCHIEDEN Sirat] (Arbeitsweise) — nicht [FEST]
- **Entschieden von:** Sirat

## Anlass

Sirat hat die Arbeitsweise von fluvo gegen seine Vorlesungsnotizen zu agiler Softwareentwicklung (Manifest, Scrum, Kanban, INVEST) prüfen lassen. Befund am 2026-10-06:

- **Agil in der Form:** iterativ nach ADR 0014, Product Owner (Sirat) und Prozess-Hüter (Jarvis) klar getrennt, strenge Definition of Done (Arbeitszyklus), Board im Cockpit, Risiken und Hypothesen zuerst (R1/R2, Annahmen-Log).
- **Nicht agil im Ergebnis:** Nach rund drei Wochen und 55 Gesprächsrunden gibt es viel Dokumentation, aber noch kein fachliches Software-Inkrement. Abgenommen wurden Dokumente, nicht Software; der Pilot hat noch nichts ausprobiert. Drei Konzept-Pakete liefen gleichzeitig, ein Risikotest blieb offen, das größte Code-Paket (AP-015) ist ein Epic statt einer kleinen Story. Es gab keine geplante Rückschau auf die eigene Arbeitsweise und keine Messung des Arbeitsflusses.

## Entscheidung

fluvo arbeitet nach **Kanban als Grundgerüst plus drei Bausteinen aus Scrum** (Story, Review, Retrospektive). Der Arbeitszyklus (ADR 0004) bleibt unverändert als Definition of Done — agil heißt hier **kleiner und öfter**, nicht weniger sorgfältig.

1. **WIP-Limit: höchstens 2 Arbeitspakete gleichzeitig `in Arbeit`** — eines, das baut (Code), und eines, das klärt (Konzept, Risikotest, Entscheidung). Ein neues Paket beginnt erst, wenn eines fertig, blockiert oder bewusst pausiert ist (Kanban: „beende Begonnenes zuerst"). Pausierte Pakete gehen zurück auf `freigegeben` mit Vermerk.
2. **Kleine Scheiben nach INVEST.** Code-Pakete sind Scheiben von wenigen Arbeitstagen, jede für sich prüfbar und vorführbar. Große Vorhaben (z. B. AP-015) werden als **Epic** geführt und in Scheiben-APs zerlegt. Jedes AP trägt einen **Story-Satz**: „Als [Rolle] will ich [Ziel], damit [Nutzen]."
3. **Vorführung am Ende jedes Pakets mit Code** (Sprint Review). In Phase 6 sieht oder probiert Sirat das Ergebnis selbst — Testlauf, Befehl, Bildschirm, Testanruf — und bestätigt es. Alle **2–3 Scheiben** sieht auch **der Pilot** einen Stand (Kundenfeedback).
4. **Zeitbox für Konzeptarbeit:** höchstens **3 Gesprächsrunden** je Konzeptstück. Danach wird gebaut; was offen bleibt, wird am Code geklärt oder als Frage geführt.
5. **Priorität sichtbar:** Jedes AP hat einen **Rang** mit Halbsatz-Begründung (Nutzen · Risiko · Notwendigkeit). Die Übersicht in `docs/arbeitspakete/README.md` ist danach sortiert — das ist das Product Backlog (Ort geändert, siehe Nachtrag 2026-12-24).
6. **Mini-Retrospektive in jeder Übergabe** (`/handoff`): drei Zeilen — was lief gut, was hat gebremst, was ändern wir. Eine Änderung am Ablauf wird als ADR festgehalten.
7. **Durchlaufzeit messen:** Jedes AP führt `In Arbeit seit` und `Fertig am`. Das Cockpit soll daraus die Durchlaufzeit je Paket zeigen — eigenes Paket (AP-016), Umsetzung nur auf Sirats Ansage.

**Bewusst nicht übernommen:** feste 2-Wochen-Sprints, tägliches Daily Scrum, Burndown-Chart, Stunden-Schätzungen. Sie lohnen sich für Teams mit mehreren Menschen, nicht für einen Gründer mit KI-Team.

## Betrachtete Alternativen

- **Scrum vollständig:** feste Sprints, alle Termine, Schätzungen. Verworfen — hoher Aufwand bei einer Person, Sirats Notizen selbst: „Scrum ist sehr viel mehr Aufwand."
- **So weiterarbeiten wie bisher:** verworfen — Risiko, weiter Dokumente statt Software zu liefern und Kundenfeedback zu spät zu bekommen.
- **Arbeitszyklus lockern, um schneller zu sein:** verworfen — Kern-Qualität (Zustandsmaschine, RLS, Event-Log) bleibt von Anfang an voll (ADR 0014).

## Folgen

- `jarvis.md` §4/§4a/§4b, `CLAUDE.md`, `_vorlage.md`, `docs/arbeitspakete/README.md` und `/handoff` sind angepasst.
- Sofort angewandt: AP-003 (K1) und AP-007 (K5) pausiert (zurück auf `freigegeben`), damit nur AP-005 (K3) im Klär-Platz läuft; danach K5, danach die erste AP-015-Scheibe im Bau-Platz.
- AP-015 wird zum Epic und in Scheiben-APs zerlegt.
- AP-016 (Durchlaufzeit im Cockpit) angelegt, `vorgeschlagen`.
- Ein Warnsignal aus den Notizen — „fehlendes technisches Wissen beim Product Owner" — wird durch die Vorführung (Punkt 3) und die Code-Übersicht (`docs/code-uebersicht.md`, Agent `code-erklaerer`) abgefedert.

## Nachtrag 2026-12-24: Backlog ohne Tabelle im Repo (Punkt 5)

**Status:** angenommen (Sirat, 2026-12-24). Die Übersicht entsteht aus den Kopfzeilen der AP-Dateien (`pnpm backlog`, Cockpit), weiter nach Rang sortiert. Die Tabelle in `docs/arbeitspakete/README.md` entfällt: Zwei Zweige mit je einem neuen Paket änderten immer dieselbe Datei. Begründung und verworfene Wege: [AP-272](../arbeitspakete/AP-272-nummern-und-uebersicht.md).
