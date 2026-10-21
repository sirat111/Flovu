# AP-073 · Zeitwahl beim Quittieren: zugesagte Zeit je Bestellung

- **Status:** vorgeschlagen
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-10-21
- **Herkunft:** Auftrag Sirat (bei der Vorführung von AP-068 vermisst)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Epic AP-060 (Ansage 2026-10-19), Bau nach Planfreigabe
- **Phase:** —
- **Rang:** 2.9 — Nutzen: die Annahme sagt beim Quittieren eine Zeit zu, die auf dem Bon und in der Jetzt-Leiste steht; Notwendigkeit: FA-06 ist so entschieden, AP-068 hat die Zeit bewusst ausgelassen (L37/L49); vor AP-072 (Sirat 2026-10-21)
- **Epic:** AP-060
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Aushilfe an der Annahme will ich beim Quittieren einer KI-Bestellung mit einem Tipp die zugesagte Zeit wählen (30 · 45 · 60 Min, KI-Zeit vorausgewählt), damit Küche und Fahrer wissen, bis wann die Bestellung raus muss, und die Jetzt-Leiste die Fälligkeit statt der Eingangszeit zeigt.

Nach FA-06 (ENTSCHIEDEN) quittiert die Annahme eine KI-Bestellung **durch Antippen einer Zeit** aus dem Raster; die von der KI genannte Zeit ist vorausgewählt und markiert. Vorbestellungen haben keine Zeitknöpfe („OK“). Das Ereignis `order.acknowledged` aus AP-068 nimmt die Zeit als **optionales** Feld `confirmed_minutes` auf; alte Ereignisse bleiben gültig. Die Jetzt-Leiste zeigt groß die **Fälligkeit** (Eingang + zugesagte Zeit) statt der Eingangszeit; das Blatt zeigt die Zeit und erlaubt das Umstellen (nur heute). Hand-Bestellungen bekommen die Zeit bei der Anlage (L49 — Teil dieses Pakets oder AP-069/070, bei der Planung entscheiden).

**Vorführung:** Eine unquittierte KI-Bestellung in der Jetzt-Leiste zeigt drei Zeitknöpfe mit der KI-Zeit vorausgewählt; ein Tipp quittiert mit dieser Zeit; die Leiste zeigt danach die Fälligkeit („bis 21:15“) für die nächste wartende Bestellung; im Blatt steht „zugesagt 45 Min · bis 21:15“ und lässt sich umstellen; `pnpm demo` zeigt das Ereignis mit `confirmed_minutes`.

## Einordnung

- **Berührt:** [FEST] Regel 4 (Merkmal, kein Zustand), 5 (Fälligkeit rechnet der Server), 7, 8 · [ENTSCHIEDEN Sirat] FA-06 (Zeitknöpfe, KI-Zeit vorausgewählt, Vorbestellung per „OK“), K3 Z. 71 (`order.acknowledged` trägt `confirmed_minutes`) · ADR 0010 (Nachtrag AP-068: Zeit als optionales Feld) · [OFFEN] L37, L49 aus AP-060; Zeitraster je Restaurant (K8/FA-17 `override_minutes` — Werte sind „z. B. 30 · 45 · 1 Std“, nicht festgelegt); `quoted_minutes` von der KI (Voice-Adapter existiert noch nicht — bis dahin aus Demo/Seed); Q69 (Bestellnummern) unabhängig
- **Business Brain:** —
- **Nicht Teil dieses Pakets:** Bon-Druck mit der Zeit (AP-002), Zwangsdruck nach 2 Minuten, Live-Meldung (AP-067), Restzeit-Balken, Kundennachricht bei längerer Wahl (FA-06: keine im Piloten), Einstellungsseite für das Raster (Inhaber-Scheibe — vorerst fester Standard je Restaurant)

## Abnahmekriterien

- [ ] Datenmodell: `orders.quoted_minutes` (von der KI genannt, optional) und `orders.confirmed_minutes` (zugesagt, optional) als neue Spalten per Migration; Grant nur auf `confirmed_minutes`; `createOrder` nimmt `quoted_minutes` optional entgegen (Hand-Bestellung: `confirmed_minutes` direkt, falls L49 hier).
- [ ] `acknowledgeOrder` nimmt `confirmed_minutes` optional entgegen (Raster-Wert oder frei in Minuten, Grenzen im Schema); Ereignis `order.acknowledged` trägt den Wert; ohne Wert bleibt alles wie in AP-068 (Vorbestellung „OK“).
- [ ] Umstellen der Zeit nach dem Quittieren (nur heute, nur offene Bestellung) als eigener Kern-Befehl mit Ereignis; nicht rückwärts in die Vergangenheit.
- [ ] Leseweg liefert `quoted_minutes`, `confirmed_minutes` und die vom Server gerechnete Fälligkeit (`due_at`); die App rechnet nicht.
- [ ] App: Zeitknöpfe in Jetzt-Leiste und Blatt (Raster 30 · 45 · 60, KI-Zeit vorausgewählt und markiert „KI hat X Min genannt“), Vorbestellung ohne Zeitknöpfe mit „OK“; Jetzt-Leiste zeigt groß die Fälligkeit; Blatt zeigt und stellt die Zeit um; Busy-Zustand und Idempotenz wie AP-068.
- [ ] Zwei-Tenant-Test, Idempotenz (Wiederholung mit gleicher Zeit wirkungslos; andere Zeit → Umstellen-Pfad), Ereignis-Payload personenfrei; `pnpm check`, E2E mit axe grün; Vorführung bestätigt.

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner` + `architect` | Plan; Schnitt L49 (Hand-Bestellung) hier oder AP-070; `due_at` im Server |
| 2 | `tdd-guide` | Tests zuerst (Kern, Route, App, E2E) |
| 3 | `type-design-analyzer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect` | Wächter |
| 4 | `code-reviewer`, `silent-failure-hunter` | Prüfung ohne Vorwissen |

## Schritte

1. Plan, Freigabe (inkl. Fragen unten). 2. Server-PR (Migration, Schemas, Befehle, Leseweg, Demo). 3. App-PR. 4. `/review`, `/verify`, Vorführung, `/handoff`.

## Arbeitszyklus

- [ ] 1 · Planen — Plan liegt vor, **Sirat hat freigegeben** am …
- [ ] 2 · Testen zuerst — Tests geschrieben, waren rot: …
- [ ] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [ ] 4 · Prüfen — `/review` durch … (ohne Vorwissen), Blocker: keine
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

- **Zeitraster:** Welche Knöpfe? Vorschlag 30 · 45 · 60 Minuten plus „andere“ (Eingabe in 5-Minuten-Schritten). Je Bestellart gleich, oder Abholung/Mitnehmen kürzer (z. B. 15 · 20 · 30)?
- **Vorauswahl:** die von der KI genannte Zeit (FA-06) — und wenn keine vorliegt (Hand, Demo): fester Standard je Liefergebiet (Zonenwert, L49) oder je Bestellart?
- **Hand-Bestellung:** Zeit bei der Anlage wählen (L49) schon hier, oder bei AP-069/070 (Bestellung von Hand)?
- Freigabe des Plans.

## Ergebnis

Wird beim Abschluss ausgefüllt.
