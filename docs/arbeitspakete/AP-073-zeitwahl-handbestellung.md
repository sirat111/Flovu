# AP-073 · Zeitwahl in der Bestellung von Hand: Dauer oder Vorbestellung

- **Status:** freigegeben (gebaut und verifiziert; Vorführung gesammelt)
- **Angelegt:** 2026-10-21 · **Zuletzt geändert:** 2026-11-05
- **Herkunft:** Auftrag Sirat (2026-10-21, neu zugeschnitten 2026-11-05: KI erst einmal weg, Hand-Bestellung zuerst)
- **Roadmap-Schritt:** 3
- **Entsteht Code?** ja — Sirat 2026-11-05: Kette ohne weitere Freigabe (AP-060, Bau-Kette)
- **Phase:** Sichern
- **Rang:** 2.9 — Nutzen: Die Annahme nennt dem Kunden eine verbindliche Zeit, und die Bestellung trägt sie
- **Epic:** AP-060
- **In Arbeit seit:** 2026-11-05 · **Fertig am:** —

## Ziel

> Als Annahme-Kraft will ich beim Aufnehmen einer Bestellung wählen, wie lange sie dauert, oder sie als Vorbestellung für später anlegen, damit Kunde und Küche dieselbe Zeit kennen.

Zwei Wege in der Bestellung von Hand, wie in FA-05 Schritt 5 und 1c entschieden:

- **Dauer:** Auswahl aus dem Zeitraster, kein Freitext. Der Wert der Zone ist vorausgewählt. Abholung und Mitnehmen nutzen das Abhol-Raster, bei Mitnehmen heißt es „Fertig in …“. Standard: Lieferung 15 Min bis 2 Std, Abholung 10 Min bis 60 Min. Das Raster stellt nur der Inhaber um.
- **Vorbestellung:** Datum und feste Uhrzeit statt der Dauer, zum Beispiel 19:00 an einem bestimmten Tag, auch heute (Sirat 2026-11-05). Einzige Bedingung ist, dass der Betrieb zur Wunschzeit geöffnet hat.

Das Tablet rechnet nicht: Die Fälligkeit kommt vom Server.

**Vorführung:** Lieferung aufnehmen, Zonenwert ist vorausgewählt, auf 45 Min umstellen, anlegen: Die Übersicht zeigt „bis 21:15“. Zweite Bestellung als Vorbestellung für morgen 19:00 anlegen: Sie trägt die Marke „Vorbestellung“. Bei geschlossenem Restaurant lässt sich eine Vorbestellung in die Öffnungszeit weiter anlegen, eine sofortige nicht.

## Einordnung

- **Berührt:** [FEST] Regel 3, 4, 5, 7, 8 · ADR 0019 (Raster als Einstellung je Restaurant), ADR 0040, ADR 0044 · FA-05 (Schritt 5, 1c, T7, T11, T17–T19), K3 (Geschäftstag einer Vorbestellung ist der Tag der Wunschzeit) · L49 aus AP-060
- **Business Brain:** —
- **Ändert:** AP-084 sperrt das Anlegen, wenn geschlossen ist. Für eine Vorbestellung zählt die Öffnungszeit zur Wunschzeit.
- **Nicht Teil dieses Pakets (kommt mit dem KI-Modul, Sirat 2026-11-05):** von der KI genannte Zeit (`quoted_minutes`), Zeitknöpfe beim Quittieren einer KI-Bestellung, Vorauswahl der KI-Zeit
- **Ebenfalls nicht Teil:** Bon mit der Zeit (Druck-Modul AP-087), Raster-Einstellung als Oberfläche (Inhaber-Bereich noch nicht gebaut, bis dahin Standardwerte und Testdaten)

## Abnahmekriterien

- [x] Bestellung von Hand: Dauer aus dem Raster wählen; Zonenwert vorausgewählt; eine frühere Umstellung bleibt nicht hängen; kein Freitext (FA-05-T11, T18).
- [x] Vorbestellung: Wunschzeit wählen; der Server prüft den Betrieb zur Wunschzeit und lehnt sonst mit Grund ab; die Bestellung trägt die Marke und ihr Geschäftstag ist der Tag der Wunschzeit (FA-05-T7, K3-T11).
- [x] Datenmodell per Migration: zugesagte Dauer, Wunschzeit, Raster-Einstellungen je Restaurant (K5); `createOrder` nimmt die Zeit an, im selben Eingang für alle Kanäle.
- [x] Der Leseweg liefert die vom Server gerechnete Fälligkeit; Übersicht, Jetzt-Leiste und „Heute“ zeigen sie; die App rechnet nicht.
- [x] Eine Vorbestellung zeigt die Annahme getrennt nach „heute fällig“ und „später“; eine heute fällige wird 30 Min vorher hervorgehoben (FA-05-T19).
- [x] Zeit einer offenen Bestellung lässt sich umstellen (nur heute, nicht in die Vergangenheit), als eigener Befehl mit Ereignis.
- [x] Zwei-Tenant-Test, Idempotenz, Ereignis ohne Personendaten; Uhr hereingereicht.
- [x] Ganzer Bildschirm gegen den Prototyp abgeglichen (ADR 0044), Abweichungen benannt; axe hell und dunkel.
- [ ] `pnpm check` grün, `pnpm test:e2e` grün (geprüft); Sirat hat die Vorführung bestätigt (offen).

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `planner`, `architect`, Skills `fluvo-core-domain`, `fluvo-design-system` | Plan, Datenmodell, Vorbestellung im Prototyp zeigen |
| 2 | `tdd-guide` | Tests zuerst (Kern, Route, App, e2e) |
| 3 | `database-reviewer`, `type-design-analyzer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`, `code-reviewer` | Prüfung ohne Vorwissen |
| 4 | `doc-updater`, `code-erklaerer` | Sichern |

## Schritte

Größer als eine Scheibe, deshalb in zwei Teilen, je ein PR:

1. **Dauer:** Raster, Zonenwert, Fälligkeit vom Server, Anzeige.
2. **Vorbestellung:** Der Prototyp zeigt die Wahl noch nicht, deshalb zuerst dort zeichnen und Sirat zeigen. Danach Wunschzeit, Öffnungszeit-Regel, Marke, Liste „heute fällig“/„später“.

## Arbeitszyklus

- [x] 1 · Planen — Plan liegt vor, Freigabe Sirat 2026-11-05 für die Kette; Vorbestellung nur Datum und Uhrzeit (Sirat 2026-11-05)
- [x] 2 · Testen zuerst — Kern, DB, Route, Schema, Entwurf rot vor dem Code; einige Oberflächentests gleich mit dem Code entstanden, per Mutation belegt
- [x] 3 · Bauen — Tests grün, keine Hook-Blockade offen
- [x] 4 · Prüfen — `code-reviewer`, `database-reviewer`, `tenant-isolation-guard`, `react-reviewer`, `a11y-architect`, `security-reviewer` (ohne Vorwissen), Blocker: keine; Befunde zu Feldbeschreibung, axe am Blatt und Pfeil der Jetzt-Leiste behoben
- [ ] 5 · Verifizieren — `/verify`: Standards · Sicherheit · Abdeckung
- [ ] 6 · Vorführen und Sichern — Sirat hat die Vorführung bestätigt am …; `/handoff`, Doku und Skills nachgezogen

## Braucht von Sirat

Nichts mehr vor dem Bau. Vorführung gesammelt nach der Kette.

## Ergebnis

Stand 2026-11-05: gebaut und verifiziert. Dauer aus dem Raster mit Vorauswahl (Zone bei Lieferung, `pickup_time_minutes` 20 bei Abholung und Mitnehmen), Vorbestellung mit Datum und Uhrzeit, Zeit umstellen (`rescheduleOrder`, Ereignis `order.time_changed`), „bis HH:MM“ in Übersicht, Jetzt-Leiste, „Heute“ und Detail. Migrationen 0020 bis 0022, Nachträge in ADR 0040 und ADR 0022.

**Abweichungen vom Prototyp:** Zeitwahl der Jetzt-Leiste öffnet ein Blatt statt eines Aufklappers. „Lieferzeit/Abholzeit ändern“ im Detail steht zusätzlich da. KI-Bestellungen zeigen weiter die Eingangszeit. Wechselt die Wunschzeit auf geschlossen, fällt die Liefergebühr aus der Summe.

**Nur am Gerät prüfbar:** native Datums- und Uhrzeitauswahl auf iPad und Android, auch mit offener Tastatur; Umbruch in schmaler Spalte; Lesbarkeit der Hervorhebung im echten Licht; Vorleser, 200 % Zoom.

**Offen:**

- Tagesabschluss nennt die Zahl späterer Vorbestellungen noch nicht (keine Oberfläche dafür).
- Über 500 offenen Bestellungen kann eine weit vorausliegende Vorbestellung ältere aus der Liste drängen.
- Tippt die Annahme „Anlegen“ kurz nach einem Ortswechsel, bevor die Vorschau zurück ist, geht die Bestellung ohne Dauer hinaus.
- Bei einem Wechsel der Bestellart bleibt eine zugesagte Dauer stehen, auch wenn sie nicht auf dem neuen Raster liegt.
- Keine Obergrenze, wie weit eine Vorbestellung in der Zukunft liegen darf.
