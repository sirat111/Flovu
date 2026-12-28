---
description: Schreibt die Übergabe-Notiz dieser Sitzung und zieht die Doku nach
---

Schließe die Sitzung sauber ab.

1. Doku nur nachziehen, wo sich heute wirklich etwas geändert hat: Agent `doc-updater` für offene Fragen und fehlende ADRs, die Roadmap nur bei einem Stufenwechsel. Agent `code-erklaerer` nur, wenn neue Bausteine dazugekommen oder weggefallen sind. Agent `architektur-chronist`, wenn sich ein Baustein, eine Abhängigkeit zwischen Paketen oder einer der Abläufe in `docs/architektur/ist.md` geändert hat oder `pnpm check:architektur` rot ist. Verlauf gehört in Git.
2. Schreibe `docs/handoffs/JJJJ-MM-TT-kurztitel.md`, höchstens rund 300 Wörter, mit:
   - **Offen / blockiert** und worauf es wartet; was **ungeprüft** ist. Jeden offenen Entwurf mit Nummer und Stand der Prüfungen nennen: Der Merge-Wächter endet mit der Sitzung, ein späteres Rot meldet dann niemand. Die nächste Sitzung startet ihn neu (`docs/entwicklung.md` „Der Merge-Wächter“)
   - **Nächster Schritt** — so konkret, dass ein Agent ohne Vorwissen anfangen kann
   - **Entscheidungen** (mit Verweis auf ADR)
   - **Retrospektive** (ADR 0018), drei Zeilen: Was lief gut? Was hat gebremst? Was ändern wir? Prüfe dabei das WIP-Limit (höchstens 2 APs `in Arbeit`) und ob ein Konzeptstück die Zeitbox von 3 Runden überschritten hat. Eine Änderung am Ablauf schlägst du Sirat als ADR vor.

   Was erledigt ist und welche Dateien sich geändert haben, steht in AP-Datei und Git und kommt nicht in die Notiz.
3. Verschiebe alle Notizen außer den letzten drei mit `git mv` nach `docs/archiv/handoffs/`.
4. Zeige mir die Notiz in Kurzform im Chat.

Einchecken und hochladen nur als Teil eines freigegebenen Pakets (`.claude/rules/git.md` „Einchecken“), sonst erst, wenn ich es sage.
