# Roadmap

Stand: 2026-12-30 · Quelle: [briefing.md](briefing.md) §7

Ziel ist ein dünner Durchstich für den Piloten: **Anruf → Bestellung → gedruckter Bon.** Der Pilot startet in zwei Schritten (Sirat 2026-11-13): zuerst Annahme am Tablet plus Bon, danach das KI-Telefon. Die Produktion läuft seit 2026-11-21 unter `app.flovu.de` ([AP-159](arbeitspakete/AP-159-produktions-start.md)).

**Regel: Hier stehen nur Stufen und ihr Status, je Zelle höchstens ein Satz.** Kein Verlauf, keine Scheiben, keine PR-Nummern. Stand je Paket: [AP-Übersicht](arbeitspakete/README.md). Stand der Konzept-Artefakte: [konzept/README.md](konzept/README.md). Verlauf: Git. `pnpm check` prüft die Größe dieser Datei.

Vorgehen: Durchstich-Spur ([ADR 0014](decisions/0014-vorgehen-durchstich-spur.md)), Kanban mit kleinen Scheiben ([ADR 0018](decisions/0018-agiles-arbeiten-kanban-review.md)).

Status-Werte: `offen` · `als Nächstes` · `in Arbeit` · `fertig (geprüft)` · `blockiert`

## Risikotests

| # | Test | Status | Kurzstand |
|---|---|---|---|
| R1 | Rufumleitung am Pilot-Anschluss ([AP-001](arbeitspakete/AP-001-rufumleitung-test.md)) | freigegeben | Anrufernummer kommt an; offen: Klingeldauer, „besetzt“, Anschlussart (Q1) |
| R2 | Bon-Druck am Star TSP143IV über CloudPRNT ([AP-002](arbeitspakete/AP-002-drucker-test.md), [ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)) | in Arbeit | Gerät am Testserver geprüft; offen: 58 mm, Druck ohne Internet (Q8) und der erste Bon am Produktions-Server |

## Durchstich-Spur (ADR 0014)

| Stufe | Schritt | Status |
|---|---|---|
| 0 | Fundament (Konzept): Architekturbild, K5-Ausschnitt, K3 | fertig (geprüft) |
| 1 | Kern als Code mit Tests (Zustandsmaschine, Preise, `createOrder`, Mandantentrennung, Event-Log) | fertig (geprüft) — alle Scheiben von [AP-015](arbeitspakete/AP-015-kern-durchstich.md) abgenommen |
| 2 | Telefon-KI gegen Retell; K4 entsteht im Bau | in Arbeit — Epic [AP-192](arbeitspakete/AP-192-anrufmanager-ki.md): Bestellung per Telefon samt Extras, Kombis, Nachkontrolle und Übergabe an einen Menschen gebaut; offen: einzelne Vorführungen, echte Testanrufe, Live-Schalten |
| 3 | Annahme minimal + Bon-Druck | in Arbeit — Annahme gebaut; Druck samt Nachdruck, geändertem Bon und Notdruck gebaut; offen: Probe am echten Drucker |
| 4 | Zehn Testanrufe, danach Konzept nachziehen | offen |

K2, K8, K9, K10 und K11 bleiben „dünn“ und wachsen mit dem Code. Zurückgestellt: Fahrer-Teil (ADR 0008), FA-24, weitere Sprachen, Betreiber-Monitoring. flovu kassiert im Piloten nicht ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)).

## Bauschritte (Briefing §7, großes Bild)

| # | Schritt | Status |
|---|---|---|
| 0 | Agentic Operating System | fertig (geprüft) |
| 0b | Monorepo-Gerüst ([AP-014](arbeitspakete/AP-014-monorepo-geruest.md)) | fertig (geprüft) |
| 1 | Kern: Tenant, Speisekarte, Bestellung, Zustandsmaschine, Event-Log, RLS | fertig (geprüft) — siehe Stufe 1 |
| 2 | Manuelle Annahme + Bon-Druck (inkl. Offline-Test) | in Arbeit — siehe Stufe 3 |
| 3 | Anrufmanager KI (Retell) | in Arbeit — siehe Stufe 2 |
| 4 | Fahrer-PWA (QR, Geliefert/Zahlart, Kassensturz) | offen — nach dem ersten Piloten als eigene App (ADR 0008) |
| 5 | Küchendisplay | offen |
| 6 | Website mit Online-Zahlung und Kundendomains | in Arbeit — Epic [AP-268](arbeitspakete/AP-268-website.md); erste Scheibe Schaufenster ([AP-269](arbeitspakete/AP-269-website-schaufenster.md)) fertig; Bestell-Eingang ([AP-306](arbeitspakete/AP-306-website-bestell-eingang.md)) im Bau |
| 7 | Betreiber-Bereich: Abrechnung und Marge ([ADR 0069](decisions/0069-betreiber-bereich-abrechnung-und-provision.md)), Speisekarten-Digitalisierung | in Arbeit — Epic [AP-205](arbeitspakete/AP-205-betreiber-bereich-bau.md) |

**Abweichung von Briefing §7:** Der Fahrer-Teil kommt nach dem ersten Piloten als eigene App (ADR 0008, berührt [FEST 17], → Q19). Der erste Pilot läuft Anruf → Bestellung → Bon plus Tresen (Abholung, Mitnehmen); bezahlt wird an der Kasse des Restaurants (ADR 0033), „Hier essen“ läuft über die bestehende Kasse (ADR 0010). Bei Lieferung druckt flovu zwei Bon-Exemplare; das Tür-Bargeld läuft wie heute auf Papier.

## Vor dem Pilot

- **Technisch, erster Schritt (Tablet plus Bon):** Produktion läuft; offen sind Drucker und erster Bon im Restaurant, Gerätedurchgang am Tablet mit Drucker und die restlichen Punkte von [AP-159](arbeitspakete/AP-159-produktions-start.md).
- **Technisch, zweiter Schritt (KI-Telefon):** R1, Stufe 2 und 4; Live-Meldung ([AP-067](arbeitspakete/AP-067-live-meldung.md)) und Notdruck ([AP-229](arbeitspakete/AP-229-notdruck.md)) sind fertig.
- **Nicht technisch:** AVV, Verarbeitungsverzeichnis und DSFA; Prüfung durch Anwalt und Steuerberaterin.
