---
description: Konzeptarbeit starten oder fortsetzen — Stand zeigen, nächstes Artefakt im Dialog erarbeiten
argument-hint: [Artefakt-ID wie K1, FA-03 — optional]
---

Konzeptarbeit für flovu ($ARGUMENTS).

1. Lies `docs/konzept/README.md` (Artefakt-Landkarte) und die zugehörigen Arbeitspakete.
2. **Ohne Argument:** Zeig Sirat in höchstens zehn Zeilen den Stand (was ist abgenommen, was im Entwurf, was leer) und schlage vor, was als Nächstes gebraucht wird: Konzept entsteht fallweise mit dem Code (ADR 0014), nicht in der Reihenfolge der Landkarte. Abgenommen werden nur die K1-Durchstich-Fälle, K3 und der K5-Ausschnitt; K2, K8, K9, K10 und K11 bleiben dünn und wachsen mit.
3. **Mit Argument oder nach Sirats Wahl:** Lade den passenden Skill (`konzept-anwendungsfall`, `konzept-diagramme`, `konzept-vertraege`, `konzept-gespraechsdesign`) und erarbeite das Artefakt **im Gespräch**:
   - Erst nachlesen, was Briefing und Business Brain schon sagen — das nicht erfragen.
   - Dann fragen, was nur Sirat weiß (Ablauf im Restaurant, Ausnahmen, Zahlen). Wenige, gezielte Fragen; eine Runde nach der anderen. Nie einen fertigen Anwendungsfall vorlegen, den er nur noch abnicken soll.
   - Den Entwurf, die Rückverfolgung und die Gegenprüfung gegen Nachbar-Artefakte, Briefing und Business Brain übernimmt `requirements-engineer`. Er redet nicht mit Sirat: Seine Fragen stellst du.
   - **Zeitbox (ADR 0018):** höchstens 3 Gesprächsrunden je Konzeptstück. Danach sagst du es Sirat und schlägst das Bauen vor; Offenes klärt sich am Code oder wird eine Frage.
   - **Nichts erfinden.** Geschäftsregeln, Abläufe, Fristen und Zahlen kommen von Sirat, vom Piloten, von Anwalt oder Steuerberaterin. Was fehlt, steht als `> **Frage an Sirat:**` im Artefakt oder als Qn in `docs/open-questions.md`.
   - Mehrere vertretbare Wege: `/council <Frage>`; Sirat entscheidet, `architect` schreibt den ADR.
4. Ergebnis unter `docs/konzept/…` ablegen, Status in der Landkarte und im Arbeitspaket nachziehen.
5. Vor „abgenommen": einmal ins Kreuzverhör (Skill `grilling` mit Sirat, oder Gegenlesen durch `architect` / den passenden Wächter) und Sirats ausdrückliches Ja.

Übergang zum Bauen: Die Testszenarien aus K1 und K7 werden in Phase 2 zu Tests, die Verträge aus K6 zu Zod-Schemas; ab dann ist das Schema maßgeblich, nicht mehr das Dokument.

Kein Code, der kommt nur auf Ansage je Arbeitspaket. Nichts Vertrauliches aus dem Business Brain in die Artefakte, das Repo ist öffentlich: keine Geschäftszahlen, Preise oder Kostensätze, kein Name des Piloten, nur der Verweis auf die Vault-Seite und „der Pilot“.
