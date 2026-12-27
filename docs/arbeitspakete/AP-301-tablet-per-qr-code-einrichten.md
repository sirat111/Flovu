# AP-301 · Neues Tablet per QR-Code einrichten

- **Status:** vorgeschlagen
- **Angelegt:** 2026-12-27 · **Zuletzt geändert:** 2026-12-27
- **Herkunft:** Auftrag Sirat (Entscheidung vom 2026-12-27, Folge aus [AP-274](AP-274-tablet-einrichten-code-pruefen.md))
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Ansage steht aus
- **Phase:** —
- **Rang:** 3.68 — Nutzen: Ein neues Tablet ist ohne Abtippen des langen Geräte-Codes eingerichtet; nicht eilig
- **Epic:** —
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Inhaber will ich ein neues Tablet einrichten, indem es einen QR-Code von meinem Handy scannt, damit ich keinen langen Geräte-Code abtippen muss.

Sirat hat am 2026-12-27 den QR-Code gewählt und den kurzen Code zum Tippen verworfen: Der Geräte-Code bleibt so lang und so geschützt wie heute, an der Datenbank ändert sich nichts.

**Vorführung** (nur bei Code): wird beim Planen festgelegt.

## Einordnung

- **Berührt:** [FEST] Mandantentrennung (unverändert) · [STACK] Token-Regel aus `.claude/rules/security.md` (mindestens 128 Bit, an Restaurant und Zweck gebunden, nur als Hash gespeichert) bleibt eingehalten · [OFFEN] beim Planen prüfen
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** ein kürzerer Code zum Tippen. Er bräuchte eine Ausnahme von der Token-Regel, eine neue Tabelle und eine Sperre gegen Raten.

## Abnahmekriterien

Entwurf, wird beim Planen geschärft.

- [ ] Ein neues Tablet lässt sich einrichten, ohne den Geräte-Code zu tippen: Es scannt einen QR-Code, den der Inhaber-Bereich anzeigt.
- [ ] Der Geräte-Code ist nicht kürzer oder schwächer als heute. Er steht in keinem Log und in keinem Teil einer Adresse, der an den Server geht.
- [ ] Der Weg von Hand (Code eintippen oder Link) bleibt als Rückfall.
- [ ] Ohne Kamera oder ohne Erlaubnis für die Kamera kommt eine klare Meldung mit dem Weg zum Rückfall.
- [ ] Zwei-Tenant-Test: Der Code eines Restaurants richtet kein Tablet eines anderen ein.
- [ ] Mit Tastatur und Vorleser bedienbar (WCAG 2.2 AA), am echten Tablet angesehen.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect` | Zuschnitt; fremder Baustein oder eigener Code für den QR-Code |
| 2 | `tdd-guide`, Skill `fluvo-offline-pwa` | Tests zuerst, dann bauen |
| 3 | `security-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Prüfen ohne Vorwissen |

## Schritte

1. Planen: wer den Code zeigt und wer scannt, was im QR-Code steckt, Baustein oder eigener Code.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- Die Ansage, dass gebaut wird.
- Beim Planen: Ja oder Nein zu einem kleinen fremden Baustein für den QR-Code. Die Alternative ist eigener Code. Noch nicht angefragt.

## Ergebnis

—
