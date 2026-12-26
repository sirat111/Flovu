# Abgleich mit Retell (ADR 0068)

Stand je Agent in `voice_agent_syncs`. Code in `packages/modules/voice/src/`: `sync-state.ts` (Sperre, Buchungen, Rückzug), `sync-agent.ts`, `publish-agent.ts`, `create-agent.ts`, `sync-events.ts`, `register-voice-module.ts`.

**Je Rolle getrennt** (`orderBinding` / `fallbackBinding`): Jede Rolle läuft durch dieselben drei Teile. `syncVoiceAgent` gleicht beide ab, `combineSyncResults` fasst zusammen: Scheitert einer, scheitert der Abgleich, ohne das Ergebnis des anderen zu verlieren, Erfolg wie Fehler. Eigene Takte je Rolle: `voice_sync` und `voice_drift` für den Bestell-Agenten, `voice_fallback_sync` und `voice_fallback_drift` für den Notfall-Agenten (Codes mit Präfix `fallback_`). Jeder Takt sucht, gleicht ab und bucht nur Stände seiner Rolle (`rowsOfRole`); nie zwei Rollen in einem Lauf zusammenfassen, sonst verdeckt der Fehler der einen die Meldung der anderen. Höchstens ein nicht widerrufener Agent je Restaurant und Rolle.

## Drei Teile, nie Netz in einer Transaktion

1. Transaktion: Stand sperren (`FOR UPDATE SKIP LOCKED`, sonst `busy`, nie warten), Fingerabdruck vergleichen, Sperre mit Zufalls-Token und Ablauf nehmen, `synced_fingerprint` leeren.
2. Ohne Transaktion: Der Adapter schreibt den vollständigen Stand, nie Teiländerungen, und liest ihn zurück.
3. Transaktion: gebucht wird nur, wenn `reclaim` die Sperre mit dem eigenen Token findet, sonst `lease_lost`. Kam während Teil 2 eine Änderung (`change_seq`), bleibt der Stand `pending`.

Wirft Teil 2, gibt `releasedOnThrow` die Sperre frei.

**Live-Schutz:** Teilt der Entwurf die Ablauf-Version einer veröffentlichten Version, schreibt der Adapter nichts (`live_flow_shared`). Wie `unauthorized`, `not_found`, `invalid_request` und `setup_rejected` gibt das sofort `failed`.

## Veröffentlichen und Rückweg

- Die erste Version und jede neue Vorlagen-Version gehen nur per `pnpm voice:publish-agent` live.
- Automatisch nur mit `FLOVU_VOICE_AUTO_PUBLISH=data_only`, nur vom Takt und nur bei reiner Namensänderung: Vorlagen-Version und Rahmen (`agentSpecFrameFingerprint`, alles außer den Namen) gleich der veröffentlichten Fassung (`shouldAutoPublish`).
- Jede gebuchte Version des Bestell-Agenten steht in `voice_agent_publications` (die des Notfall-Agenten nie: ihr Fingerabdruck entsteht aus der zweiten Nummer).
- **Rückweg:** `pnpm voice:restore-agent` bucht die vorige, sobald Retell sie als veröffentlicht bestätigt (`restore-agent.ts`), nur für den Bestell-Agenten; bei Retell ändert sich nichts. Solange eine zurückgenommene Version über der gebuchten liegt (`ROLLED_BACK`), veröffentlicht kein Takt von selbst, `voice:publish-agent` nur mit `--replace-restored`, und der Tageslauf prüft nur, ob Retell die Version noch als veröffentlicht führt. Gehört sie zu einer anderen Vorlagen-Version als der Server, warnt der Befehl (Notfallplan, Fall K), sperrt aber nicht.
- `pnpm voice:sync-agent [--create]` legt an oder gleicht ab, veröffentlicht nie und holt einen `failed` zurück.

## Markieren und Takt

- `sync-events.ts` teilt jede Kartenart fest ein (`mark` / `ignore` / `mark_new_price`). Eine neue Art im Kern lässt die Typprüfung scheitern, bis sie eingeteilt ist. Der Handler setzt nur `pending` und zählt `change_seq` hoch. Kartenereignisse markieren nur die Rolle `order`, `tenant.transfer_phone_changed` nur `fallback`.
- Takt über `ctx.timers.every` (Kern `timer-pass.ts`):
  - `listTenants` liest im Rundblick nur Restaurant-Kennungen (`listTenantsWithDueVoiceSync` mit Rolle und deren Vorlagen-Version; Policies `voice_sync_scan` und, für die Rolle aus `voice_agents`, `voice_call_audit_scan`).
  - `runTenant` bekommt einen `TenantScope` und arbeitet nur über `scope.transaction`, also `withTenant`.
  - Meldungen gibt der Lauf als `notices` zurück; `reported_at` wird erst in `afterNotices` gebucht. `rate_limited` beendet den Durchlauf (`stopPass`).
- **Rückzug:** Ein gescheiterter Versuch zählt `attempts` (1/2/4/8/16 min, beim sechsten `failed`). Ein Lauf, der nichts buchen konnte (Wurf, `busy`), ist kein Versuch: `holdBack` hält das Restaurant zurück und verdoppelt die Wartezeit über `hold_count` bis 16 min. Jede Buchung eines Laufs setzt `hold_count` auf 0.

## Gegenprobe und Wächter

- **Gegenprobe** (`readBack` in `admin.ts`): Gesendetes muss gleich zurückkommen; `NEVER_SET_*` muss leer sein; jeder Freitext in einem Feld, das flovu nicht sendet, ist eine Abweichung (`hasForeignText`). Schreibt Retell ein neues Feld mit harmlosem Text aus, gehört es nach `WITHOUT_EFFECT`.
- **Ausfall-Wächter** (`apps/api/src/voice-provider-watch.ts`, Probe `providers/retell/probe.ts`): alle 5 Minuten eine lesende Anfrage für das ganze Konto; der dritte Fehlschlag in Folge meldet `server.voice_provider_down`, Erinnerung je Grund alle 6 h; `rate_limited` zählt nicht. Er sieht die Verwaltung, nicht die Telefonie.
- **Einstellungen:** `FLOVU_RETELL_ADMIN_API_KEY` ist ein eigener Schlüssel, nie einer aus `FLOVU_RETELL_API_KEYS`. Ohne ihn läuft kein Takt, markiert wird trotzdem. Mit ihm ist `FLOVU_PUBLIC_HOST` Pflicht, sonst bricht der Start ab.
