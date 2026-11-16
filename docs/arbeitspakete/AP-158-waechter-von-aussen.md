# AP-158 · Wächter von außen und Notfallplan

- **Status:** vorgeschlagen
- **Angelegt:** 2026-11-14 · **Zuletzt geändert:** 2026-11-16
- **Herkunft:** Auftrag Sirat
- **Roadmap-Schritt:** 3 (vor dem Pilot)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 2.9397 — Risiko: ein Ausfall im Abendgeschäft fällt sonst zuerst dem Restaurant auf
- **Epic:** AP-151
- **In Arbeit seit:** — · **Fertig am:** —

## Ziel

> Als Betreiber will ich binnen Minuten erfahren, wenn fluvo nicht erreichbar ist, und wissen, was dann zu tun ist, damit das Restaurant nicht auf mich warten muss.

Ein Dienst außerhalb des Servers ruft regelmäßig `/api/health` auf und benachrichtigt Sirat. Dazu ein kurzer Notfallplan: was Sirat prüft, was das Restaurant tut (Papier, ADR 0013), wann zurückgerollt wird.

## Einordnung

- **Berührt:** [ADR 0013](../decisions/0013-internetausfall-papier-statt-offline-warteschlange-im-piloten.md) · [OFFEN] Q52 · Überwachungsdienst ist ein neuer Unterauftragsverarbeiter (nur Erreichbarkeit, keine Personendaten)
- **Business Brain:** nichts
- **Nicht Teil dieses Pakets:** Bau des Meldewegs für Fehler ([AP-089](AP-089-fehler-sichtbarkeit.md)); der Wächter stellt dessen Nachrichten zu (ADR 0060)
- **Mitzunehmen aus AP-089 und AP-154:** Zustellung echter Meldungen und Vorführung auf dem Testserver; fester Rechnername des Wächters in der Prüfung der Adresse; Warnzeile, wenn im Internet-Betrieb nur „Protokoll“ eingestellt ist; Warnzeilen `proxy.rejected_socket` und `proxy.unreadable_sender` auf die Meldeliste
- **Mitzunehmen aus AP-157:** Lebenszeichen „lebt“/„gescheitert“ der Sicherung an den Wächter anschließen (gebaut, am Ersatz geprüft)

## Abnahmekriterien

- [ ] Ein absichtlich gestoppter Testserver führt zu einer Nachricht an Sirat; Dauer bis zur Nachricht gemessen
- [ ] Ablaufendes Zertifikat und voller Datenträger werden vor dem Ausfall gemeldet
- [ ] Der Notfallplan steht auf einer Seite in Alltagssprache und ist einmal durchgespielt
- [ ] Der Dienst steht als Frage in `docs/open-questions.md` und auf der Liste für den Anwalt
- [ ] Meldungen von Sicherung und Lebenszeichen enthalten nur Status und Zeit; Fehlernachrichten tragen nur technische Kennungen ohne Restaurant- oder Personenbezug (ADR 0060), nie Texte oder Programmausgaben; der Notfallplan deckt auch Datenpanne und Einbruch: Restaurant informieren, Zugänge widerrufen, Stand vor dem Einbruch (ADR 0059)
- [ ] Gewählter Dienst: nimmt Text mit einer Meldung an und leitet ihn weiter; je Signal eine eigene Melde-Adresse; Sitz und Verarbeitung in der EU, auch die Zustellung; Aufbewahrungsfrist bekannt; AVV-Frage geklärt (Q90)

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | Jarvis | Vorschlag Dienst, Notfallplan |
| 2 | `compliance-guard` | Gegenlesen |

## Braucht von Sirat

- Wahl des Dienstes und Konto dort; Weg für die Nachricht (Mail, Handy).

## Ergebnis

—
