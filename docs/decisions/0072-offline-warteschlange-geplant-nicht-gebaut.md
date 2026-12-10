# 0072 · Offline-Warteschlange: geplant, nicht gebaut

- **Status:** angenommen
- **Datum:** 2026-12-10
- **Stufe:** [STACK] — stellt einen Satz in [ADR 0013](0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) richtig. Briefing §2 Nr. 18 (Offline-First für Küche und Bon, [FEST]) und §5.5 bleiben als Ziel unverändert.
- **Entschieden von:** Sirat

## Anlass

ADR 0013 Punkt 2 sagt, die Offline-Warteschlange „bleibt gebaut" und sei im Piloten nur nicht der Arbeitsweg. Im Code gibt es sie nicht: `apps/web-staff/src/pwa/pwa-config.ts` hält ausdrücklich fest, dass es keine Outbox gibt, und schreibende Befehle gehen direkt per HTTP an den Server. Ein Skill und ein Prüf-Agent verlangten die Warteschlange trotzdem als geltendes Muster.

## Entscheidung

Die Offline-Warteschlange (Aktionen mit Idempotenz-Schlüssel sammeln und bei Netz-Rückkehr nachspielen) ist **geplant, nicht gebaut**. Sie wird erst gebaut, wenn Sirat es ansagt, frühestens nach dem ersten Piloten. Bis dahin gilt bei Ausfall: Papier (ADR 0013), Erkennung des Ausfalls nach [ADR 0045](0045-verbindungs-und-stoerungserkennung-tablet-app.md), der nur lesbare Stand der offenen Bestellungen nach [ADR 0051](0051-offline-lesestand-annahme-indexeddb.md). Ohne Netz wird nichts angelegt, gerechnet oder nachgesendet.

## Betrachtete Alternativen

| Alternative | Dafür | Dagegen |
|---|---|---|
| **Als geplant kennzeichnen** (gewählt) | Doku und Code stimmen überein; das Produktziel bleibt | Briefing Nr. 18 ist für die Annahme vorerst nicht erfüllt |
| Offline-First für die Annahme als Ziel streichen | Kein offenes Versprechen | Produktentscheidung, ändert [FEST] Nr. 18; ohne Pilot-Erfahrung verfrüht |
| Warteschlange jetzt bauen | Erfüllt das Briefing | Im Piloten kein Arbeitsweg (ADR 0013); viel Code ohne Nutzen vor dem Pilot |

## Folgen

- Skill `fluvo-offline-pwa` und Agent `react-reviewer` beschreiben den gebauten Stand; die Warteschlange steht dort unter „später".
- Briefing §5.5 trägt einen Hinweis auf den gebauten Stand.
- Kommt die Warteschlange, sind ADR 0045 und 0051 neu zu bewerten (dort bereits als Auslöser genannt).

## Wann neu bewerten

Nach dem ersten Piloten, wenn Ausfälle häufiger oder länger sind, als Papier trägt, oder sobald Küchendisplay oder Fahrer-Ansicht gebaut werden.
