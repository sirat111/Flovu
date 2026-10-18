---
description: Entwurfs-Workflow für eine fluvo-Seite auf System B — Richtung, drei Stimmungen, Prüfung, Vorführung mit Wahl, Sicherung (kein Code)
argument-hint: <Seite, z. B. "Annahme Hauptansicht", "Inhaber Tagesabschluss">
---

Entwurfs-Workflow für fluvo: $ARGUMENTS. Entwurf, kein Produktionscode — wird die Seite später gebaut, läuft sie zusätzlich durch den Arbeitszyklus (§4a), und der gewählte Entwurf ist die Vorlage für Phase 2.

Grundlage: **System B nach Impeccable** (ADR 0030, `docs/konzept/oberflaechen/varianten/b-impeccable/`: DESIGN.md, design.json, PRODUCT.md, bausteine.md, Surface Brief, pruefverfahren.md). System A (`design-system.md`) ist Archiv. Gearbeitet wird Seite für Seite auf der Design-Leinwand (AP-012); Annahme = Android-Tablet quer ≈ 1280 × 800.

| # | Schritt | Wer | Tor |
|---|---|---|---|
| 1 | **Richtung** — Sirats Prompt für die Seite; daraus die fünf Fragen und der Modus (Operate/Persuade) aus `fluvo-ui-design` in 2–5 Sätzen; bediente K1-Fälle und Klickzahl je Normalablauf; dazu **drei Stimmungs-Steckbriefe** (Name, Palette-Ausprägung, Schrift, Dichte, Signatur-Geste), klar verschieden | Jarvis im Gespräch mit Sirat | Sirat bestätigt Richtung und Steckbriefe |
| 2 | **Drei Stimmungen entwerfen** — je Stimmung ein **frischer `ui-designer`-Auftrag**, parallel, mit gleichem Brief und eigenem Steckbrief; je Vorschlag alle Zustände (leer, laden, offline, abgelehnt, Fehler), hell und dunkel, Artboards `.dc.html` | 3 × `ui-designer` | drei Vorschläge auf der Leinwand, Jarvis veröffentlicht |
| 3 | **Prüfen je Vorschlag** — Barrierefreiheit (`a11y-architect`) und Kritik nach `pruefverfahren.md` § 4 (siehe unten); Mindestregeln aus ADR 0030 eingehalten | `a11y-architect` + frischer Prüfer | kein P0/P1 offen; sonst zurück nach 2 für diese Stimmung |
| 4 | **Vorführen** — Sirat sieht die drei nebeneinander mit je einer Kurzzeile (Stimmung, Kritik-Punkte, Hauptprobleme); **eine** Rückmelderunde; Sirat wählt **einen** | Jarvis mit Sirat | Sirats Wahl |
| 5 | **Sichern** — gewählte Stimmung als Regel in System B zurückschreiben (DESIGN.md-Tokens und Named Rule, design.json, bausteine.md, Surface Brief der Seite); Kritik-Schnappschuss ablegen; AP-012, Landkarte und ggf. Skills `fluvo-design-system`/`fluvo-ui-design` nachziehen | `ui-designer` + `doc-updater` | System B und AP-012 aktualisiert |

**Warum drei frische Aufträge statt einer mit drei Varianten:** Ein Agent, der drei Varianten zugleich entwirft, lässt sie ineinanderlaufen; drei unabhängige Aufträge mit je eigenem Steckbrief liefern klar verschiedene Looks und laufen parallel, während der gemeinsame Brief Ablauf und Regeln gleich hält.

### Kritik vor der Vorführung (Schritt 3)

Nach `b-impeccable/pruefverfahren.md` § 4, je Vorschlag:

- **A — Design-Blick:** ein Prüfer **ohne Vorwissen** über die Entwurfsabsicht (bekommt nur Brief, PRODUCT.md, DESIGN.md, bausteine.md, Prüfverfahren und die Artboards seiner Stimmung — nicht die anderen beiden).
- **B — Belege:** Qualitätsboden § 2, Verbotskatalog § 3, fluvo-Prüfpunkte F1–F13 § 3.4, Kontrast hell und dunkel.
- A ist fertig, bevor B dazukommt; dann zusammengeführt. Laufen beide in einem Kontext: erste Zeile `DEGRADED: single-context (<Grund>)`.
- **Bericht:** Nielsen 0–4 je Heuristik (/40), Urteil „für fluvo gemacht oder austauschbar?", kognitive Last, Personas aus § 4 (Annahme: u. a. „Jana", „Deniz"), **3–5 Hauptprobleme P0–P3**, Fragen an Sirat am Ende.
- Die Abschluss-Prüfung § 6 (`ship`/`fix`/…) gilt erst für den Bau, nicht für den Entwurf.

Barrierefreiheit (`a11y-architect`) bleibt eigenständig und ist nicht Teil der Design-Kritik.

Regeln: Zurück ist erlaubt (Befund in 3 → zurück nach 2), vorwärts springen nicht. Zeitbox nach ADR 0018: höchstens drei Gesprächsrunden je Seite. Mindestregeln aus ADR 0030 gelten für jede Stimmung; eine neue Schrift oder andere Abhängigkeit ist eine Frage an Sirat. Nichts erfinden, was nur Sirat oder der Pilot weiß — als Frage führen. Nichts Vertrauliches aus dem Business Brain und kein Pilotname in Artboards oder Dokumenten. Kein Code.
