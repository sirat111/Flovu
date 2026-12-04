# AP-201 · Stand nachziehen: Roadmap, Druck-Skill, Paket-Status

- **Status:** fertig (geprüft)
- **Angelegt:** 2026-12-02 · **Zuletzt geändert:** 2026-12-02
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9545 — Notwendigkeit: Der Sitzungs-Hook lädt die Roadmap in jede Sitzung, und Agenten bauen nach dem Druck-Skill; beide waren veraltet (Qualitätsaudit 2026-12-02, I4-04 bis I4-08)
- **Epic:** —
- **In Arbeit seit:** 2026-12-02 · **Fertig am:** 2026-12-02

## Ziel

> Als Sirat will ich, dass Roadmap und Druck-Skill den heutigen Stand des Codes zeigen und der Paket-Status vorbereitet ist, damit jede Sitzung und jeder Agent vom richtigen Stand ausgeht.

Jede Aussage ist am Code des Hauptzweigs (Commit e442b620) und an Git belegt, nicht aus den AP-Dateien abgeschrieben.

## Einordnung

- **Berührt:** nichts [FEST]; Regel 10 (Adapter) und ADR 0056/0058 nur beschreibend
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Übersicht und andere AP-Dateien ändern (Sirats ungesicherte Änderungen im Hauptordner, sonst Konflikte), `README.md`, `CLAUDE.md`, `.claude/agents/jarvis.md`, Code

## Abnahmekriterien

- [x] `docs/roadmap.md` nennt Produktion, Druck und Telefon-KI richtig, nur Stufen mit Status, innerhalb der Wortgrenze
- [x] `.claude/skills/fluvo-printing/SKILL.md` beschreibt Status, Idempotenz-Schlüssel, Auslöser und Bon-Inhalt wie im Code und sagt, dass die Störungsanzeige nicht gebaut ist
- [x] Ein frischer Agent hat Roadmap und Skill Zeile für Zeile am Code geprüft, ohne offenen Befund
- [x] `pnpm check:docs` und die Format-Prüfung grün
- [x] Toter Verweis in AP-192 gemeldet, Status-Tabelle liegt vor

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | am Code und an Git belegen, schreiben |
| 2 | `general-purpose` (frisch, ohne Vorwissen) | Roadmap und Skill Zeile für Zeile am Code gegenlesen |

## Schritte

1. Stand am Code und an Git (`git log`, `gh pr list --state merged`) belegen.
2. Roadmap und Druck-Skill neu fassen.
3. Status-Tabelle für alle Pakete auf „in Arbeit“ oder „wartet auf …“ erstellen.
4. Gegenlesen, `pnpm check:docs`, Format-Prüfung.

## Status-Tabelle (Vorschlag, nichts geändert)

Belegt am Hauptzweig e442b620. „Epic“ belegt keinen WIP-Platz; ohne Epics stehen neun Pakete auf „in Arbeit“, die Grenze ist zwei. Die Entscheidung trifft Sirat; umgesetzt wird erst, wenn seine ungesicherten Änderungen im Hauptordner gesichert sind.

| AP | Status laut Übersicht | Status laut Git | Vorschlag |
|---|---|---|---|
| [AP-002](AP-002-drucker-test.md) | in Arbeit | Gerätetest am Testserver eingecheckt (PR 126); seither kein Commit dazu; Produktions-Drucker ist Kriterium von AP-159 | zurück auf `freigegeben` (offen: 58 mm, Q8); erster Bon an der Produktion läuft unter AP-159 |
| [AP-015](AP-015-kern-durchstich.md) | in Arbeit (Epic) | alle sechs Scheiben AP-017 bis AP-022 `fertig (geprüft)` | Epic `fertig (geprüft)` |
| [AP-038](AP-038-prototyp-oberflaechen.md) | in Arbeit (Epic) | offene Scheiben AP-046 (`freigegeben`), AP-079 (`freigegeben (pausiert)`) | bleibt Epic, keine Änderung |
| [AP-060](AP-060-annahme-app.md) | in Arbeit (Epic) | offene Scheiben AP-067, AP-086, AP-096, AP-097 | bleibt Epic, keine Änderung |
| [AP-086](AP-086-nachdruck-heute.md) | in Arbeit | S1–S4 mit PR 269 am 2026-11-30 gemergt; S5 (Störungsanzeige = AP-087 S7), S6, S7 nicht gebaut; S5 baut gerade eine parallele Sitzung | S1–S4 als `fertig (geprüft)` abschließen (Vorführung laut AP am 2026-11-27 bestätigt); S5–S7 als eigene Pakete führen |
| [AP-087](AP-087-druck-modul.md) | in Arbeit (Epic) | gebaut: S1 Verteiler, S2 Drucker als Gerät (PR 174), S3 Layout, S4 Auslöser, S6 Abhol-Route (PR 167); nicht gebaut: S5 Notdruck, S7 Störungsanzeige, S9 echtes Gerät; S8 am Code nicht eindeutig belegt | bleibt Epic; Scheiben-Tabelle mit Stand nachziehen, S8 klären |
| [AP-117](AP-117-pilot-karte-sicher-erfassen.md) | in Arbeit (wartet auf Vorführung) | PR 128 am 2026-11-12 gemergt; Phase 6 offen | Vorführung nachholen oder als überholt durch die Produktion `fertig` setzen — Sirat entscheidet |
| [AP-118](AP-118-onboarding-strecke.md) | in Arbeit (Epic) | offene Scheiben AP-119, AP-120, AP-122, AP-123; Zonen- und Zeiten-Import mit PR 261 gemergt | bleibt Epic, keine Änderung |
| [AP-119](AP-119-speisekarte-import-kern.md) | in Arbeit (wartet auf Vorführung) | PR 135 am 2026-11-12 gemergt; Karte des Piloten wurde damit in der Produktion eingespielt (AP-159 hakt „über den Einrichtungs-Befehl angelegt“ ab) | `fertig (geprüft)`, wenn Sirat den Produktions-Import als Vorführung gelten lässt |
| [AP-120](AP-120-onboard-befehl.md) | in Arbeit (wartet auf Vorführung) | PR 163, 165, 166 gemergt; derselbe Produktions-Beleg wie AP-119 | wie AP-119 |
| [AP-151](AP-151-pilot-betrieb-einrichten.md) | in Arbeit (Epic) | offene Scheiben AP-158 (`blockiert`), AP-159, AP-165, AP-186 | bleibt Epic, keine Änderung |
| [AP-159](AP-159-produktions-start.md) | in Arbeit | PR 259 und 264 gemergt, Produktion läuft; offen u. a. Probebestellung bis zum Bon, Gerätedurchgang, Speicher und Prüfungen der Produktion | bleibt `in Arbeit` — der eine Klär-Platz |
| [AP-188](AP-188-pruefkette-verlaesslich.md) | in Arbeit | PR 267 am 2026-11-30 gemergt; Vorführung (drei grüne Läufe) nicht abgehakt | Vorführung nachholen, dann `fertig (geprüft)` |
| [AP-189](AP-189-wackeliger-test-inhaber-angebote.md) | in Arbeit (wartet auf Merge und Bestätigung) | Reparatur cef9647d steckt in PR 269, gemergt 2026-11-30 | „Merge“ ist erledigt; nach Sirats Bestätigung `fertig (geprüft)` |
| [AP-190](AP-190-wackeliger-test-packer-start.md) | in Arbeit (wartet auf Merge und Bestätigung) | Reparatur 467e6ab7 steckt in PR 269, gemergt 2026-11-30 | wie AP-189 |

Dazu ein Paket, das nicht auf „in Arbeit“ steht, aber falsch: [AP-192](AP-192-anrufmanager-ki.md) steht auf `vorgeschlagen (Epic)`, obwohl die Scheiben AP-193, AP-196 und AP-197 gebaut und `fertig (geprüft)` sind — Vorschlag: `in Arbeit (Epic, belegt keinen WIP-Platz)`. Die Roadmap führt Stufe 1 schon als fertig und Stufe 2 als in Arbeit; die Übersicht zieht nach, sobald Sirat entscheidet.

Folgt Sirat allen Vorschlägen, bleiben ohne Epics nur AP-159 und dieses Paket auf `in Arbeit`.

## Gemeldet, nicht repariert

- **Toter Verweis:** [AP-192](AP-192-anrufmanager-ki.md) Zeile 64 verweist auf `AP-194-voice-entscheidungen.md`. Die Datei fehlt auf dem Hauptzweig; sie liegt ungesichert in Sirats Hauptordner. Wird mit seinen Änderungen gesichert.
- **Repo-Name:** `README.md` Zeile 3 und `.claude/agents/jarvis.md` Zeile 18 nennen das Repo `Fluvo`; es heißt `sirat111/Flovu`. Beide Dateien sind bei Sirat ungesichert geändert, deshalb hier nicht angefasst.
- **ADR 0056 Zeile 75** beschreibt die Warnung „Bon nicht gedruckt“ als Teil des Druckwegs; gebaut ist sie nicht (siehe Skill, Abschnitt „Noch nicht gebaut“). Der ADR bleibt richtig als Entscheidung, nur der Stand fehlt dort.
- **Falscher Text in der Annahme (Code, Folge-Paket):** `apps/web-staff/src/today/print-texts.ts` sagt, der Bon drucke von selbst nach dem Quittieren; das Druck-Modul hört aber nur auf `order.created` und `order.reprinted`. Dazu zwei veraltete Texte „Bon-Druck ist noch nicht eingerichtet“ (`new-order/OrderConfirmation.tsx`) und „Bon noch nicht gedruckt“ (`orders/OrderDetailSheet.tsx`). Heute trifft das nur nicht quittierte Bestellungen (die es ohne Telefon-Bestellung noch nicht gibt) bzw. zeigt Falsches nach jeder Handanlage. Passt zur laufenden Druck-Sitzung (Störungsanzeige).

## Braucht von Sirat

- Entscheidung je Zeile der Status-Tabelle (angefragt 2026-12-02).
- Ansage für Commit, Push und Pull Request dieses Pakets.

## Ergebnis

Geändert: `docs/roadmap.md` (Stand 2026-12-02, Produktion, Druck, Telefon-KI, Stufe 1 fertig), `.claude/skills/fluvo-printing/SKILL.md` (Datenmodell, Auslöser, Ablauf, Bon-Inhalt, Abschnitt „Noch nicht gebaut“), diese Datei, eine Zeile in der Übersicht. Geprüft: ein frischer Agent las Roadmap und Skill Zeile für Zeile am Code; kein Befund „falsch“, sechs ungenaue Stellen, alle nachgezogen oder hier gemeldet. `pnpm check:docs`, Prettier und `check:traces` grün; volles `pnpm check` nicht gelaufen (nur Doku). Offen: Sirats Entscheidungen zur Status-Tabelle, das Folge-Paket für die falschen Drucktexte in der Annahme, Commit und Pull Request auf Sirats Ansage.
