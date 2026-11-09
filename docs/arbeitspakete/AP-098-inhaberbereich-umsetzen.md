# AP-098 · Inhaberbereich umsetzen (Bau-Kette Inhaber)

- **Status:** in Arbeit (Epic, belegt keinen WIP-Platz)
- **Angelegt:** 2026-11-09 · **Zuletzt geändert:** 2026-11-09
- **Herkunft:** Auftrag Sirat (2026-11-09: „Inhaberbereich entwickeln“, Ziel Mittwoch 2026-11-11, 23 Uhr)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — von Sirat angesagt am 2026-11-09 (Kette, ohne Freigabe je Paket, eins nach dem anderen)
- **Phase:** —
- **Rang:** 2.1 — Notwendigkeit: der Inhaber muss Karte, Zonen, Zeiten und Personen selbst pflegen und den Tag abschließen können; Termin von Sirat
- **Epic:** —
- **In Arbeit seit:** 2026-11-09 · **Fertig am:** —

## Ziel

> Als Inhaber will ich meinen Betrieb vom Handy aus überblicken, den Tag abschließen und Speisekarte, Lieferzonen, Öffnungszeiten und Personen selbst pflegen, damit ich dafür niemanden brauche.

Der Prototyp aus [AP-079](AP-079-prototyp-inhaber-bereich.md) wird zur echten App gegen das echte Backend. Die Lücken im Backend, die der Prototyp markiert, entstehen je Seite mit.

**Vorführung:** gesammelt am Ende, am Handy und am Tablet: jede Seite einmal durchgeklickt, eine Änderung je Seite gespeichert und im Protokoll wiedergefunden.

## Einordnung

- **Berührt:** FA-12, FA-16, FA-17, FA-18 · ADR 0025, 0032, 0033, 0041, 0050 · [OFFEN] Q17, Q43, Q47 (Pflegebefehl, wird hier gebaut)
- **Business Brain:** keiner
- **Nicht Teil dieses Pakets:** Seite „KI und Annahmestopp“ (Backend fehlt ganz, hängt an AP-001 und dem KI-Modul), Tagesänderung der Lieferzeit durch die Annahme, bekannte Lieferorte (FA-24), Betreiber-Zentrale

## Bau-Kette

Eins nach dem anderen in der Kopie `.claude/worktrees/w-inhaber`, je Paket der volle Arbeitszyklus, Prüfung durch Agenten ohne Vorwissen, `/verify`, Commit, Push, PR gegen `main`. Vorführungen gesammelt; bis dahin Status „freigegeben (gebaut, PR …)“. Die Kette hält an bei rotem Wächter-Blocker, [FEST]-Berührung, neuer Abhängigkeit oder neuem externen Dienst.

| # | AP | Inhalt | Bauzeit (Schätzung) |
|---|---|---|---|
| 1 | [AP-099](AP-099-inhaber-geruest-uebersicht.md) | Leiste, Seitenwechsel, Profil, Übersicht mit Tageszahlen | 3–5 Std |
| 2 | [AP-100](AP-100-inhaber-tagesabschluss.md) | Tagesabschluss | 4–6 Std |
| 3 | [AP-101](AP-101-speisekarte-grundpflege.md) | Speisekarte: Liste, „momentan aus“, Preise, neu, archivieren | 5–7 Std |
| 4 | [AP-102](AP-102-speisekarte-extras-allergene.md) | Speisekarte: Name, Nummer, Kategorie, Extras, Allergene, Steuersatz | 4–6 Std |
| 5 | [AP-103](AP-103-lieferzonen-pflegen.md) | Lieferzonen pflegen | 5–7 Std |
| 6 | [AP-104](AP-104-oeffnungszeiten-pflegen.md) | Öffnungszeiten und Ausnahmen | 6–8 Std |
| 7 | [AP-105](AP-105-inhaber-protokoll.md) | Protokoll | 3–4 Std |
| 8 | [AP-106](AP-106-mitarbeiter-geraete.md) | Mitarbeiter und Geräte | 4–5 Std |
| 9 | [AP-107](AP-107-speisekarte-extras.md) | Speisekarte: Extras je Größe (aus AP-102 ausgegliedert) | 2–4 Std |

Summe 34–48 Stunden Bauzeit. Grundlage: Die Bau-Kette vom 2026-11-05 hat ihre Schätzung ungefähr getroffen.

## Abnahmekriterien

- [ ] Alle acht Scheiben fertig (geprüft)
- [ ] Jede Seite gegen ihren ganzen Prototyp-Bildschirm abgeglichen, Abweichungen benannt
- [ ] Jede Pflege-Änderung erscheint im Protokoll mit Person und Zeit

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` | je Scheibe Schritte von PR-Größe |
| 2 | `tdd-guide` + Bau-Agent | Tests zuerst, dann bauen |
| 3 | `code-reviewer`, `react-reviewer`, `tenant-isolation-guard`, `database-reviewer`, `a11y-architect` | Prüfung ohne Vorwissen |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Braucht von Sirat

- Merge: Jarvis merged die grünen PRs dieser Kette (Sirat 2026-11-09: „Ja, du mergst“).
- Gesammelte Vorführung, spätestens Mittwoch 2026-11-11 abends.

## Ergebnis

—
