# Archiv

Hier liegen **erledigte Arbeitsmaterialien** — nur Historie, **nicht maßgeblich**. Nichts hier ist eine aktuelle Quelle der Wahrheit; der aktuelle Stand steht in den AP-Dateien, ADRs, der Roadmap, den Konzept-Artefakten und in CLAUDE.md.

Bis 2026-11 hieß das Produkt „fluvo“, heute „flovu“ ([ADR 0063](../decisions/0063-produktname-flovu.md)). Was hier liegt, behält den alten Namen.

Hierher gehören (Verschiebung per Dateisystem, AP-029 Stufe A, 2026-10-14):

- Gesprächsnotizen und Gegenlese-Protokolle der Konzeptphase (K1/K3/K5), deren Ergebnisse längst in die FA-Artefakte, ADRs und offenen Fragen eingearbeitet sind:
  - `konzept/anwendungsfaelle/_gespraechsnotizen-K1.md`
  - `konzept/anwendungsfaelle/_gegenlesen-K1.md`
  - `konzept/modelle/_gegenlesen-K3.md`
  - `konzept/modelle/_gegenlesen-K5-db.md`
  - `konzept/modelle/_gegenlesen-K5-compliance.md`
- `handoffs/` — ältere Übergabe-Notizen. In `docs/handoffs/` bleiben nur die letzten drei (AP-049, 2026-11-05).
- `audits/2026-10-19-codebase-audit.md` — voller Befundkatalog des Audits vom 2026-10-19 (AP-047, AP-049).
- `design-2026-10/` — **Design und Oberflächen bis 2026-10-16** (ADR [0031](../decisions/0031-design-archiviert-neuanfang.md)): Design-Framework, System B (Impeccable) und C (UI UX Pro Max), Kritiken, AP-012/028/031/036, ADR 0027/0030, Agent `ui-designer`, Befehl `/design`, Skills `fluvo-design-system`/`fluvo-ui-design`. Auf Sirats Wunsch archiviert — Neuanfang von null.
- `design-system-fokus-lokal/` — **lokaler Stand des Design-Systems „Fokus“ vom 18.10.2026** (Markenbuch, Bausteine-CSS, Übersichtsseite, Referenz-Screen, Browser-Prüfung). Abgelöst durch das Claude-Design-System „fluvo Fokus“; im Repo gilt nur noch `docs/konzept/oberflaechen/design-system/tokens.css` (ADR 0032, Nachtrag).
- `betrieb-vor-start/` — **Betriebs-Anleitungen aus der Zeit vor der Produktion** (bis 2026-11-21): Erklärseite zu Auslieferung und Server (`betrieb-deployment.html`), Absicherung des Testservers (`betrieb-server-absichern.html`) und der einmalige Wechsel vom Testserver zur Produktion (`betrieb-wechsel-produktion.md`). Befehle und Stand-Angaben darin gelten nicht mehr; maßgeblich sind `docs/entwicklung.md`, der Notfallplan und die Ernstfall-Anleitung.
