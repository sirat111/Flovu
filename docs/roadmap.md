# Roadmap

Stand: 2026-11-13 · Quelle: [briefing.md](briefing.md) §7

Ziel ist ein dünner Durchstich für den Piloten: **Anruf → Bestellung → gedruckter Bon.** Der Pilot startet in zwei Schritten (Sirat 2026-11-13): zuerst Annahme am Tablet plus Bon, danach das KI-Telefon.

**Regel: Hier stehen nur Stufen und ihr Status, je Zelle höchstens ein Satz.** Kein Verlauf, keine Scheiben, keine PR-Nummern. Stand je Paket: [AP-Übersicht](arbeitspakete/README.md). Stand der Konzept-Artefakte: [konzept/README.md](konzept/README.md). Verlauf: Git. `pnpm check` prüft die Größe dieser Datei.

Vorgehen: Durchstich-Spur ([ADR 0014](decisions/0014-vorgehen-durchstich-spur.md)), Kanban mit kleinen Scheiben ([ADR 0018](decisions/0018-agiles-arbeiten-kanban-review.md)).

Status-Werte: `offen` · `als Nächstes` · `in Arbeit` · `fertig (geprüft)` · `blockiert`

## Risikotests

Beide können die Architektur kippen und laufen parallel zur Spur.

| # | Test | Status | Kurzstand |
|---|---|---|---|
| R1 | Rufumleitung am Pilot-Anschluss ([AP-001](arbeitspakete/AP-001-rufumleitung-test.md)) | freigegeben | Anrufernummer kommt an; offen: Klingeldauer, „besetzt“, Anschlussart (Q1) |
| R2 | Bon-Druck am Star TSP143IV über CloudPRNT ([AP-002](arbeitspakete/AP-002-drucker-test.md), [ADR 0039](decisions/0039-druckweg-star-tsp143iv-cloudprnt.md)) | freigegeben | Gerät geprüft: CloudPRNT, Bon (Umlaute, €, QR, 80 mm) und Fehlerfälle in Ordnung; offen: 58 mm und Q8 (lokaler Druck ohne Internet) |

## Durchstich-Spur (ADR 0014)

| Stufe | Schritt | Status |
|---|---|---|
| 0 | Fundament (Konzept): Architekturbild, K5-Ausschnitt, K3 | fertig (geprüft) |
| 1 | Kern als Code mit Tests (Zustandsmaschine, Preise, `createOrder`, Mandantentrennung, Event-Log) | in Arbeit — Epic [AP-015](arbeitspakete/AP-015-kern-durchstich.md) |
| 2 | Voice-Adapter gegen die Sandbox; K4 entsteht im Bau | offen — hängt an R1 |
| 3 | Annahme minimal + Bon-Druck | in Arbeit — Annahme-Epic [AP-060](arbeitspakete/AP-060-annahme-app.md) gebaut; Druck-Epic AP-087 im Bau: Bon-Layout, StarPRNT und Druckauftrag beim Anlegen von Hand liegen samt Ereignis-Weg auf main, die Abhol-Route des Druckers (CloudPRNT) noch nicht; offen bleiben Adresse merken (AP-080), Nachdruck (AP-086) und Live-Meldung (AP-067) |
| 4 | Zehn Testanrufe, danach Konzept nachziehen | offen |

K2, K8, K9, K10 und K11 bleiben „dünn“ und wachsen mit dem Code. Zurückgestellt: Fahrer-Teil (ADR 0008), FA-24, Großbestellung, weitere Sprachen, Onboarding, Betreiber-Monitoring. fluvo kassiert im Piloten nicht ([ADR 0033](decisions/0033-fluvo-kassiert-vorerst-nicht.md)).

## Bauschritte (Briefing §7, großes Bild)

| # | Schritt | Status |
|---|---|---|
| 0 | Agentic Operating System | fertig (geprüft) |
| 0b | Monorepo-Gerüst ([AP-014](arbeitspakete/AP-014-monorepo-geruest.md)) | fertig (geprüft) |
| 1 | Kern: Tenant, Speisekarte, Bestellung, Zustandsmaschine, Event-Log, RLS | in Arbeit — siehe Stufe 1 |
| 2 | Manuelle Annahme + Bon-Druck (inkl. Offline-Test) | in Arbeit — siehe Stufe 3 |
| 3 | Anrufmanager KI (Retell) | offen — hängt an R1 |
| 4 | Fahrer-PWA (QR, Geliefert/Zahlart, Kassensturz) | offen — nach dem ersten Piloten als eigene App (ADR 0008) |
| 5 | Küchendisplay | offen |
| 6 | Website mit Online-Zahlung und Kundendomains | offen |
| 7 | Abrechnung der fluvo-Kunden (Stripe Meters), Speisekarten-Digitalisierung | offen |

**Abweichung von Briefing §7:** Der Fahrer-Teil kommt nach dem ersten Piloten als eigene App (ADR 0008, berührt [FEST 17], → Q19). Der erste Pilot läuft Anruf → Bestellung → Bon plus Tresen (Abholung, Mitnehmen); bezahlt wird an der Kasse des Restaurants (ADR 0033), „Hier essen“ läuft über die bestehende Kasse (ADR 0010). Bei Lieferung druckt fluvo zwei Bon-Exemplare; das Tür-Bargeld läuft wie heute auf Papier.

## Vor dem Pilot

- **Technisch, erster Schritt (Tablet plus Bon):** Abhol-Route des Druckers ([AP-129](arbeitspakete/AP-129-cloudprnt-route.md)), Restaurant einrichten ([AP-120](arbeitspakete/AP-120-onboard-befehl.md)), gescheiterte Zustellungen auffindbar ([AP-150](arbeitspakete/AP-150-ereignis-weg-fehler-auffindbar.md)), Server, Domain, Auslieferung und Sicherung (Epic [AP-151](arbeitspakete/AP-151-pilot-betrieb-einrichten.md), [ADR 0059](decisions/0059-pilot-betrieb-server-auslieferung-sicherung.md), Q87), Fehler-Sichtbarkeit ([AP-089](arbeitspakete/AP-089-fehler-sichtbarkeit.md)), Löschweg ([AP-088](arbeitspakete/AP-088-loeschweg-betroffenenrechte.md)), Gerätedurchgang am Tablet mit Drucker, Liste in [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md).
- **Technisch, zweiter Schritt (KI-Telefon):** R1, Stufe 2 und 4, Live-Meldung ([AP-067](arbeitspakete/AP-067-live-meldung.md)).
- **Nicht technisch:** AVV, Verarbeitungsverzeichnis und DSFA; Prüfung durch Anwalt und Steuerberaterin.
