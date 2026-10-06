---
description: Schreibt die Übergabe-Notiz dieser Sitzung und zieht die Doku nach
---

Schließe die Sitzung sauber ab.

1. Agent `doc-updater`: `docs/roadmap.md` und `docs/open-questions.md` auf den heutigen Stand bringen; fehlende ADRs für heute getroffene Entscheidungen anlegen.
   Hat sich heute Code unter `apps/`, `packages/` oder `docker/` geändert: zusätzlich Agent `code-erklaerer` — `docs/code-uebersicht.md` nachziehen.
2. Schreibe `docs/handoffs/JJJJ-MM-TT-kurztitel.md` mit:
   - **Erledigt** (geprüft / ungeprüft getrennt)
   - **Entscheidungen** (mit Verweis auf ADR)
   - **Geänderte Dateien** (die wichtigsten)
   - **Offen / blockiert** und worauf es wartet
   - **Nächster Schritt** — so konkret, dass ein Agent ohne Vorwissen anfangen kann
   - **Retrospektive** (ADR 0018), drei Zeilen: Was lief gut? Was hat gebremst? Was ändern wir? Prüfe dabei das WIP-Limit (höchstens 2 APs `in Arbeit`) und ob ein Konzeptstück die Zeitbox von 3 Runden überschritten hat. Eine Änderung am Ablauf schlägst du Sirat als ADR vor.
3. Zeige mir die Notiz in Kurzform im Chat.

Kein Commit, außer ich sage es.
