# Übergabe 2026-11-27 · Extras-Feld als Suche, Prüfkette verlässlicher

## Offen / blockiert

- **Zwei Pull Requests warten auf CI und Sirats Merge:** zuerst der zu [AP-188](../arbeitspakete/AP-188-pruefkette-verlaesslich.md) (Zweig `chore/ap-188-pruefkette-verlaesslich`), danach der zu [AP-187](../arbeitspakete/AP-187-extras-suchen-mehrfach.md) (Zweig `feat/ap-187-extras-suchen`, baut darauf auf).
- **AP-188 bleibt offen:** „dreimal hintereinander grün“ ist nicht erreicht. `owner/OwnerOffers.answers.test.tsx` kippt unter Last (Wettlauf zwischen Trefferansage und Fehlermeldung in der App); die Korrektur liegt uncommittet im Arbeitsordner von AP-086.
- **Ungeprüft:** Extras-Feld am Tablet (Bildschirmtastatur vor den Treffern, Vorleser, Fokus-Umriss im Sonnenlicht); Abdeckungsmessung; `onTestFinished` im Packer-Test unter Linux.
- **Nicht nachgezogen:** Baustein `.checks`/`.check` im Claude-Design-System „flovu Fokus“.
- **Fragen an Sirat:** Soll „Ohne“ dieselbe Bedienung bekommen? Soll der Starteintrag `serve-wegwerf` in `.claude/launch.json` ins Repo?
- **Repo umgezogen:** GitHub leitet auf `sirat111/Flovu` weiter; `CLAUDE.md`, `.claude/rules/git.md` und `origin` nennen noch die alte Adresse.

## Nächster Schritt

CI beider Pull Requests lesen (`gh pr checks <nr> --repo sirat111/Flovu`). Ist nur `OwnerOffers.answers` rot: Lauf neu starten. Bei Grün Sirat ums Mergen bitten, erst AP-188. Sobald die Korrektur aus AP-086 auf `main` liegt: `pnpm check:throwaway` dreimal fahren und AP-188 abschließen. Danach den Baustein im Design-System nachziehen (Skill `fluvo-design-system`).

## Entscheidungen

- Das Extras-Feld ist selbst die Suche, bei jeder Zahl von Extras (Sirat, nach zwei Vorführungen); kein ADR nötig.
- Abweichung in Phase 5 akzeptiert: ein Lauf rot nur an `OwnerOffers.answers` (Sirat, 2026-11-27).

## Retrospektive

- **Gut:** Messen vor dem Reparieren hat gezeigt, dass kein Test hängt; der Vergleich mit und ohne Paket hat die Schuldfrage in Minuten geklärt.
- **Gebremst:** Dreimal gebaut, weil die Bedienung erst an der echten App klar wurde; eine halbe Stunde je Prüflauf; zwei Sitzungen fuhren gleichzeitig Prüfketten auf einem Rechner. WIP-Limit weiter überschritten (mehrere Pakete warten nur auf Abschluss).
- **Ändern:** Oberflächen erst im Prototyp zeigen und nach dem Ja bauen; nie zwei Prüfketten gleichzeitig starten.
