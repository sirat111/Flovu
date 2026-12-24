# AP-025 · WhatsApp als Bestellkanal: Abgleich Vault-Konzept ↔ gebauter Kern, Entscheidungsvorlage

- **Status:** freigegeben (pausiert)
- **Angelegt:** 2026-10-12 · **Zuletzt geändert:** 2026-10-12
- **Herkunft:** Vorschlag Jarvis (Befund 2026-10-08: Repo widerspricht Business Brain) · von Sirat gewählt am 2026-10-12
- **Roadmap-Schritt:** — (Klärung; Ergebnis entscheidet, ob ein neuer Roadmap-Schritt entsteht)
- **Entsteht Code?** nein
- **Phase:** —
- **Rang:** 3 — Risiko: Der Business Brain führt WhatsApp seit 2026-10-06 im MVP, das Repo (Briefing, Roadmap, offene Fragen) kennt es nicht; ungeklärt kippt es Modulzuschnitt, Unterauftragsverarbeiter und den kritischen Pfad (Meta-Verifizierung 3–8 Wochen)
- **Epic:** —
- **In Arbeit seit:** 2026-10-12 (pausiert 2026-10-12, Klär-Platz an K0 abgegeben) · **Fertig am:** —

## Ziel

> Als Gründer will ich wissen, ob und wie WhatsApp als zweiter Bestellkanal in den gebauten Kern passt, damit ich entscheiden kann, ob es in Briefing und Roadmap kommt — und was es an Architektur, Recht und Zeitplan kostet.

Danach liegt eine Entscheidungsvorlage vor: Abgleich des Vault-Konzepts `modules/whatsapp` (Stufe 2 ohne n8n) gegen den Kern nach AP-017–AP-024, eine Liste der nötigen Änderungen, die fünf offenen Entscheidungen des Vault-Konzepts plus die Repo-Fragen mit je einer Empfehlung. Sirat entscheidet; `docs/briefing.md` wird nur auf seine Ansage geändert.

## Einordnung

- **Berührt:** [FEST 1] modularer Monolith (neues Modul, Jobs über pg-boss statt Redis) · [FEST 2] Modulgrenze · [FEST 3] ein Eingang `createOrder` · [FEST 5] Gehirn vs. Hände · [FEST 8] keine Personendaten in Logs · [FEST 10] Anbieter hinter Adaptern (`MessagingProvider`, `LlmProvider` neu) · [STACK] Jobs/Queue, LLM-Anbieter · [OFFEN] neuer Unterauftragsverarbeiter Meta (`security.md`), Q6/Q24 Stammkunde/Rufnummer als Schlüssel
- **Business Brain:** `wiki/syntheses/MVP-Scope fluvo.md` (WhatsApp im MVP, Angabe Sirat 2026-10-06, Konfidenz mittel) · `outputs/fluvo/technik/WhatsApp-Modul — Technisches Konzept.md` (Stufe 2, §10 fünf offene Entscheidungen) · `WhatsApp-Bot nach Video-Vorbild — Bauplan.md` · `Meta Tech Provider — Anleitung.md` · `wiki/syntheses/WhatsApp-Bestellkanal — Recherche.md` · `meta/open-questions.md` Q18 (Verifizierung blockiert durch Rechtsform), Q20 (Rechtsfragen zurückgestellt) · Assumptions Log A25–A27 (WhatsApp, Status prüfen — vermutlich `[Unvalidated]`) · `wiki/concepts/Modularer Monolith.md`, `Integrations-Burggraben.md` (Orderbros bietet fast dasselbe Bündel)
- **Nicht Teil dieses Pakets:** Code; Meta-Verifizierung anstoßen; Rechtsfragen beantworten (nur sammeln); Gesprächsdesign für WhatsApp (K4-Erweiterung folgt, wenn entschieden); Preismodell-Frage (WhatsApp-Gebühr hat im Vault noch keinen Platz — als Auftrag an den Business Brain formulieren)

## Abnahmekriterien

- [x] **Abgleichstabelle** Vault-Konzept ↔ Kern: jede im Konzept genannte Kern-Funktion/Tabelle (`createOrder`, `priceQuote`, `menu_items`, `wa_*`, Job `whatsapp.inbound`, Knopfpfad) dem tatsächlichen Kern-Stand zugeordnet — existiert / heißt anders / fehlt / widerspricht einer Regel
- [x] **Regelprüfung:** je [FEST]-Regel 1–10 ein Satz, ob das Konzept sie einhält; jeder Verstoß mit Vorschlag, wie er zu heilen ist (ohne die Regel anzufassen)
- [x] **Entscheidungsvorlage** mit je Frage: Optionen, Empfehlung, Begründung, was offen bleibt — für die fünf Vault-Fragen (§10) **und** die Repo-Fragen: (a) WhatsApp ins Briefing/Roadmap ja/nein/später, (b) Stufe im Durchstich (vor/nach Voice), (c) Meta als Unterauftragsverarbeiter + Rechtsfragen (§312j-Button, Art. 50 KI-VO, AVV, 24-h-Fenster), (d) LLM-Anbieter-Adapter als gemeinsame Grundlage für Voice und WhatsApp, (e) Auswirkung auf K10/K11
- [x] **Aufwandsschätzung** in Scheiben (Story-Satz je Scheibe, grob in Tagen) und Abhängigkeiten (HTTP-Grenze, Rollen, Speisekarten-API)
- [x] Gegenlesen durch `compliance-guard` (Personendaten, Meta, Logging, KI-Hinweis) und `security-reviewer` (Webhook-Signatur, Token, Rate-Limit) — Befunde eingearbeitet (2026-10-12: 5 Blocker, 8 Sollte, 3 Kann → alle in ADR 0024 §2 eingearbeitet, von Jarvis nachgelesen)
- [x] **Vertraulichkeit:** keine Geschäftszahlen, kein Pilotenname in `docs/`
- [ ] Sirat hat entschieden; Ergebnis als ADR (`architect`), neue Qn in `docs/open-questions.md`, Aufträge an den Business Brain im Abschnitt „Ergebnis" ausformuliert

## Team

| Reihenfolge | Agent / Skill | Wofür |
|---|---|---|
| 1 | `architect` + Skills `fluvo-core-domain`, `fluvo-multi-tenant`, `fluvo-voice` | Abgleich Vault-Konzept ↔ Kern, Regelprüfung, Entscheidungsvorlage, Aufwand in Scheiben |
| 2 | `compliance-guard` + Skill `fluvo-compliance` | Meta/Personendaten/§312j/Art. 50/Logging gegenlesen |
| 3 | `security-reviewer` | Webhook, Token, Rate-Limit, Unterauftragsverarbeiter gegenlesen |
| 4 | Jarvis + Sirat | Entscheidung (ggf. `/council`, wenn mehrere Wege vertretbar) |
| 5 | `architect` → `doc-updater` | ADR, Roadmap, offene Fragen; Briefing nur auf Ansage |

## Schritte

1. `architect` liest Vault-Konzept, Bauplan, Tech-Provider-Anleitung (nur lesen) und den Kern-Stand (`docs/code-uebersicht.md`, `packages/core/src`, `packages/schemas/src`, `docs/decisions/0014–0023`); schreibt `docs/decisions/0024-whatsapp-bestellkanal.md` als **Entwurf** (Status `vorgeschlagen`) mit Abgleichstabelle, Regelprüfung, Entscheidungsvorlage, Scheiben.
2. `compliance-guard` und `security-reviewer` lesen den Entwurf gegen (parallel); `architect` arbeitet Befunde ein.
3. Jarvis fasst für Sirat zusammen: Entscheidungen in einer Liste, je eine Empfehlung. Sirat entscheidet.
4. ADR auf `angenommen`/`abgelehnt`; `doc-updater` zieht Roadmap/Fragen nach; Briefing-Änderung nur auf Ansage; Aufträge an den Business Brain formulieren.

## Braucht von Sirat

- **Pausiert 2026-10-12 auf Sirats Ansage:** Vorlage (ADR 0024, Entwurf) liegt vor, Entscheidungen a–d, V3–V5 offen. Zwischenstand: Sirat meldet ein eigenes Gewerbe an — Konten bei Meta/Twilio laufen damit auf fluvo, nicht auf den Piloten (V5 vorentschieden, ADR nachziehen bei Wiederaufnahme). Für den Test gilt: neue Nummer, nie die bestehende WhatsApp-Nummer des Piloten.

- Entscheidung nach Vorlage (angefragt: offen, erwartet nach Schritt 3)
- Stand der Rechtsform (Vault Q18 sagt: Meta-Verifizierung braucht eingetragene Firma) — nur wenn sich seit dem 06.10. etwas geändert hat

## Ergebnis

—
