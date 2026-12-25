# Retell-Studio · Arbeitsbereich für den Anrufmanager KI

Hier entsteht der Gesprächsablauf (Conversation Flow) der Telefon-KI: entworfen, gebaut, getestet. Sirat arbeitet ihn mit Jarvis Phase für Phase durch ([PHASEN.md](PHASEN.md)); die Facharbeit macht der Agent `retell-architekt` (`.claude/agents/retell-architekt.md`), den Gesprächsablauf mit Sirat führt Jarvis mit dem Skill `retell-studio`.

**Grenze zum Produkt:** Was hier liegt, ist Werkbank und Prüfstand, kein Produktionscode. Der echte Anrufmanager wird in `packages/modules/voice` hinter dem `VoiceProvider`-Adapter gebaut ([AP-192](../docs/arbeitspakete/AP-192-anrufmanager-ki.md)); was hier entschieden und erprobt ist, geht von hier dorthin.

## Aufbau

| Ordner / Datei | Inhalt | In Git? |
|---|---|---|
| `PHASEN.md` | Phasenplan mit Stand und Tor je Phase | ja |
| `wissen/retell-grundlagen.md` | Retell in eigenen Worten: Bausteine, Grenzen, Preise, Datenschutz — mit Verweisen in die Doku | ja |
| `wissen/fluvo-kontext.md` | Wo im Repo und im Business Brain was zum Telefon steht | ja |
| `wissen/entscheidungen.md` | E1 … En: offen / entschieden (endgültig wird es erst per ADR) | ja |
| `wissen/erkenntnisse.md` | Was die Tests gelehrt haben (Regeln für jeden künftigen Ablauf) | ja |
| `flow/<name>/` | ein Ablauf: `build.mjs` (Bauplan), `faelle.mjs` (Testfälle), `ids.json` (Retell-IDs) | ja |
| `pruefstand/` | **Prüfstand mit der echten Vorlage** (`pnpm voice:bench`): Gesprächsfälle, Freigabe-Zahl, Kosten; siehe [README](pruefstand/README.md) | ja (Läufe nicht) |
| `ergebnisse/<name>/` | eine Datei je Simulationslauf: bestanden/durchgefallen, Begründung, Notizen | ja |
| `transkripte/<name>/<lauf>/` | vollständige Gesprächsverläufe (`.txt` lesbar, `.json` roh) | **nein** — können später Personendaten enthalten |
| `doku/` | Spiegel der kompletten Retell-Doku (364 Seiten, `INDEX.md`, `_stand.txt`) | **nein** — gehört Retell, jederzeit neu ladbar |
| `werkzeuge/` | `retell.mjs` (API-Zugang), `doku-sync.mjs`, `simulieren.mjs` | ja |

## Befehle

Ob die Vorlage des Produkts ihre Gespräche richtig führt, prüft nur `pnpm voice:bench` ([Prüfstand](pruefstand/README.md)). `simulieren.mjs` prüft die eigenen Entwürfe unter `flow/`, nicht die Vorlage des Produkts; es bleibt für Versuche im Studio.

```
pnpm voice:bench                                                     Prüfstand, Trockenlauf mit Kosten
node retell-ai/werkzeuge/doku-sync.mjs                               Retell-Doku neu spiegeln
node retell-ai/flow/pizzeria-testa/build.mjs --update                Ablauf-Entwurf bei Retell aktualisieren
node retell-ai/werkzeuge/simulieren.mjs pizzeria-testa               alle Testfälle einmal
node retell-ai/werkzeuge/simulieren.mjs pizzeria-testa --runs 3      dreimal → Quote
node retell-ai/werkzeuge/simulieren.mjs pizzeria-testa --only T3,T5  nur einzelne Fälle
node retell-ai/werkzeuge/simulieren.mjs pizzeria-testa --job <id>    vorhandenen Lauf abholen
node retell-ai/werkzeuge/simulieren.mjs bestellung --variante A --prio 1 --runs 3 --max 60 --dry-run
                                     Variante, Priorität, Obergrenze; --dry-run liest keinen Schlüssel (laufplan.md)
```

Der Retell-Schlüssel kommt aus der Benutzer-Umgebungsvariable `RETELL_API_KEY` und wird nie ausgegeben oder gespeichert.

## Regeln für diesen Ordner

- **Keine Geheimnisse**, keine Geschäftszahlen aus dem Business Brain, kein Name des Piloten („der Pilot“). Testdaten sind erfunden (Pizzeria Testa, Teststraße).
- **Ohne Rückfrage:** lesen, Entwürfe mit „TEST“ im Namen anlegen und ändern, Simulationen eigener Entwürfe.
- **Nur nach Sirats Ja:** ein echter Lauf des Prüfstands (mit seiner Obergrenze), veröffentlichen, Telefonnummern kaufen/importieren/umhängen, löschen, Konto- oder Budget-Einstellungen, echte Anrufe oder Web-Calls (kosten Minuten).
- Gesprächsverläufe echter Anrufe nie in Git, nie in Artifacts.
