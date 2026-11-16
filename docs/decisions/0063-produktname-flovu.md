# 0063 · Produktname „flovu“ statt „fluvo“

- **Status:** vorgeschlagen — Produktname von Sirat am 2026-11-16 entschieden, **vorbehaltlich Anwaltsprüfung**; Umfang der internen Namen offen (unten).
- **Datum:** 2026-11-16
- **Stufe:** [STACK] — der Produktname ist im Briefing keine [FEST]-Entscheidung (§2 nennt ihn nicht; „fluvo“ steht dort nur im Wortlaut von Punkt 17 und 20). Berührt [OFFEN] Q60, ADR 0032, ADR 0059 Frage 5.
- **Entschieden von:** Sirat

## Anlass

„fluvo“ ist als Marke eingetragen, auch für Software. **Recherchestand 2026-11-16, nur öffentliche Registerdaten, keine Rechtsberatung:**

| Zeichen | Inhaber / Register | Bedeutung für uns |
|---|---|---|
| FLUVO | Schmalenberger GmbH + Co. KG (Tübingen, Schwimmbadtechnik), DPMA 302009011600, EUIPO 008405763 | ältere Marke, gleicher Name |
| my fluvo | derselbe Inhaber, DPMA 302022011682, Klassen 9/38/42 (Software, Apps); laut Recherche auch EUIPO 018731666 | gleiche Waren- und Dienstleistungsklassen wie fluvo |
| fluvo.de, „fluvo®“ | derselbe Inhaber, Nutzung seit 1970 | Domain belegt, Zeichen in Gebrauch |
| FLOVU | nicht gefunden | — |
| FLOVUE | Philips, WIPO IR 1277809, Schutz in der EU, Kl. 9 (Software für medizinischen Ultraschall), bis 2035 | ähnlich, **zur Anwaltsprüfung** |
| FLOV | flov technologies AG, IR 1556856 (EU), CH 724942, Software | ähnlich, **zur Anwaltsprüfung** |

Domains „flovu“: .de, .eu, .ch, .io, .app frei; .com geparkt; .net seit 01/2026 belegt.

## Entscheidung

1. **Das Produkt heißt „flovu“** (Sirat, 2026-11-16) — **vorbehaltlich einer positiven Anwaltsprüfung**. Vorher wird nichts umbenannt und keine Domain gekauft (Q60). Fällt die Prüfung negativ aus, wird dieser ADR durch einen neuen mit anderem Namen ersetzt.
2. **Historie bleibt „fluvo“** (Teil E, unten).
3. **Interne Namen:** Vorschlag Option 2 mit dem Grundsatz *„Was nur Konfiguration ist und bei jedem Start neu gelesen wird, wird umbenannt. Was gespeichert ist, in eingecheckten Migrationen steht oder woran ein Wächter echte Daten erkennt, behält `fluvo`.“* — **Sirat entscheidet.**

Umgesetzt wird in sechs Scheiben nach [AP-166](../arbeitspakete/AP-166-umbenennung-flovu.md): A sichtbar (App, Bon-Logo) → B Doku/Betriebssystem → D Betrieb (Umgebungsvariablen; Images, Türsteher, Repo) → C Paketnamen (zuletzt, allein, ruhiges Fenster).

## Umfang

6277 Treffer in 1557 Dateien, dazu 15 Pfade (origin/main, 2026-11-16). Einzelheiten: [AP-166](../arbeitspakete/AP-166-umbenennung-flovu.md).

| Gruppe | Treffer | Scheibe |
|---|---:|---|
| A · Sichtbar (App, Bon, Prototyp, Design-System) | 210 | AP-167, AP-171 |
| B · Doku und Betriebssystem | 1133 | AP-168 |
| C · Code-Bezeichner (`@fluvo/*`) | 2226 | AP-169 |
| D · Betrieb und gespeicherte Namen | 1741 | AP-170, AP-172 |
| E · Historie | 967 | bleibt |

## Interne Namen — Optionen

| Option | Umbenannt | Bleibt `fluvo` | Dafür | Dagegen |
|---|---|---|---|---|
| 1 · nur außen | A + B | C, D ganz | kleinster Aufwand; rechtlich reicht, was Restaurant und Markt sehen | Agenten und Sirat lesen dauerhaft `@fluvo/*`, `FLUVO_*` in Code und `.env`; neue Texte rutschen leicht zurück auf „fluvo“ |
| **2 · außen + Konfiguration + Paketnamen (Empfehlung)** | A + B + C + D-Teil „wird umbenannt“ (Umgebungsvariablen mit Startsperre, Image-Namen, Türsteher-Datei, `application_name`, Repo-Name) | Rollen, Datenbanken, Compose-Projekt und Volume, Cookie, Browser-Speicher, Sicherungsdateien, Ordner der Pilot-Kopie und der Sicherungen | jeder Name, den Menschen und Agenten täglich lesen, heißt „flovu“; nichts Gespeichertes wird angefasst, darum kein Datenverlust und Zurückrollen ohne Datenbank-Schritt | dauerhafte Mischung (`fluvo_app` neben `FLOVU_*`), Liste in `docs/entwicklung.md` nötig; 66 Variablen in vier Umgebungen umstellen; C ist ein Großumbau über rund 1050 Dateien |
| 3 · alles | zusätzlich Rollen, Datenbanken, Volumes, Cookie, Browser-Speicher, Sicherungspräfix | nur Historie | ein Name überall | Migrationen vergeben Rechte wörtlich an `"fluvo_app"` (z. B. `0000_narrow_wolfsbane.sql`) und dürfen nie geändert werden — jede frische Datenbank braucht die Rolle unter diesem Namen; Prüf-Abfragen der Sicherung nennen `fluvo_app` fest; neuer Compose-Projektname = neues, leeres Volume; Tablets verlieren ohne Übernahme Geräte-Anmeldung (`fluvo.device-code`) und Ausfall-Stand (`fluvo-outage`); Aufbewahrung erkennt Sicherungen am Präfix `fluvo-`. Hoher Aufwand und Risiko, kein Nutzen nach außen |

**Empfehlung des Architekten: Option 2**, wie von Jarvis vorgeschlagen, mit drei Schärfungen:

- **Grundsatz erweitert** um „woran ein Wächter echte Daten erkennt“: Die Hooks (`.claude/hooks/lib.mjs`) und `tools/db-guard` erkennen Pilot-Kopie und Sicherungen an `fluvo-pilot`, `fluvo_pilot`, `fluvo-sicherung`, `FLUVO_BACKUP_DIR`. Werden die Muster mit den Tests zusammen mechanisch umbenannt, bleiben die Tests grün und der Schutz ist weg.
- **Startsperre an jedem Einstieg**, nicht nur im Server: Programm (`apps/api`), Datenbank-Zugang (`packages/db`), Sicherungs-Container (`apps/backup`), Werkzeuge mit Vorgabewerten; für den Türsteher (liest `FLUVO_HSTS_SECONDS` u. a. ohne eigenen Code) prüft der Deploy-Befehl die Umgebungsdatei.
- **C ist abtrennbar.** Ohne C bricht nichts; C bringt nur Einheitlichkeit. Sirat kann „Option 2 ohne C“ wählen und C später oder nie nachholen.

## Teil E · Historie bleibt

Archiv, Übergaben, angenommene ADRs, eingecheckte Migrationen und `open-questions-erledigt.md` behalten „fluvo“:

- Migrationen dürfen nie geändert werden (`.claude/rules/git.md`); sie sind auf Datenbanken gelaufen.
- ADRs und Übergaben sind Momentaufnahmen; Änderungen nur als Nachtrag oder neuer ADR.
- Das Archiv ist nicht maßgeblich (`CLAUDE.md`); Dateinamen wie `0033-fluvo-kassiert-vorerst-nicht.md` bleiben, damit Links gültig bleiben.

Ausgleich: je ein Hinweissatz in `docs/archiv/README.md` und `CLAUDE.md` (Zeile zu `docs/decisions/`) („bis 2026-11 hieß das Produkt fluvo“), AP-168.

## Folgen für andere ADRs (Nachträge erst bei Annahme, AP-168)

| ADR | Was heute steht | Was sich ändert |
|---|---|---|
| [0032](0032-design-system-fokus.md) Design-System „Fokus“ | „Ändert sich die Marke, ändern sich nur die `--brand-*`-Tokens.“ | Stimmt nicht mehr ganz: Die Farben können bleiben, aber es ändern sich **Wortmarke** (`icons.tsx`, Prototyp), **Bon-Logo** als Bild (`packages/modules/printing/src/logo.ts`, neu rastern, am Drucker prüfen), das Claude-Design-System „fluvo Fokus“ (Name, Markenbuch, Logos) und der Skill-Name `fluvo-design-system` → `flovu-design-system`. |
| [0059](0059-pilot-betrieb-server-auslieferung-sicherung.md) Frage 5 Domain | Empfehlung A (eigene Domain), wenn Q60 vor dem Kauf geklärt ist, sonst B (markenneutral); Drucker tragen die Domain fest ein. | Q60 heißt jetzt „Anwaltsprüfung flovu“. Positiv vor dem Einrichten der Drucker → A mit einer flovu-Domain (AP-152). Dauert die Prüfung länger, als die Server-Einrichtung warten kann → B, damit kein Drucker zweimal umgestellt wird. Text „nicht ‚fluvo‘“ in Weg B wird „nicht ‚flovu‘“. |

## Folgen für das Briefing — nur Liste, Sirat ändert selbst

| Zeile | Stelle | Art | Vorschlag |
|---|---|---|---|
| 1, 4, 23, 194, 213, 241 | Titel, Zweck, „Die Idee“, Auftragsverarbeiter, Fahrer-PWA, Regeln für Agenten | Produktname im Text | → „flovu“ |
| 67, 72 | [FEST] 17 und 20 | Produktname im Wortlaut | → „flovu“; die Entscheidungen selbst ändern sich nicht |
| 216 | „Abrechnung der fluvo-Kunden“ | Produktname im Text | → „flovu-Kunden“ |
| 124 | Ordnerbaum `fluvo/` (§5.1) | Wurzel des Repos | → `flovu/`, sobald das Repo umbenannt ist; der lokale Ordner bleibt `fluvo` |
| 7 | `[[Preismodell fluvo]]` | Verweis auf Vault-Seite | bleibt, bis der Vault-Agent die Seite umbenennt |
| 254 | `outputs/fluvo/pitch/build_deck.js` | Pfad im Vault | bleibt, bis der Vault-Agent den Ordner umbenennt |

## Nicht im Repo, aber betroffen

| Ort | Was | Wer |
|---|---|---|
| Business Brain | Q7 „Marke & Domain absichern“, Seiten mit „fluvo“ im Namen | Vault-Agent, Auftrag in AP-166; Seiten erst nach positiver Prüfung umbenennen |
| Claude-Design-System „fluvo Fokus“ | Name, Wortmarke, Logos, Markenbuch | Sirat bzw. Jarvis mit AP-167 |
| GitHub-Repo `sirat111/Fluvo` | Name, `origin` in allen Klonen | Sirat, zuletzt in AP-172 |
| Container-Registry | `ghcr.io/sirat111/fluvo-app`, `fluvo-ops`, `fluvo-backup` | neue Pakete `flovu-*`; alte bleiben für das Zurückrollen liegen (AP-172) |
| Lokale Ordner | `C:\Users\sirat\Projekte\fluvo`, Pilot-Kopie `…\fluvo-pilot`, Sicherungsordner `fluvo-sicherung` | **bleiben** — der Pfad steckt im Agenten-Gedächtnis, die Wächter erkennen die beiden anderen am Namen |

## Prüfung

Keine der zehn Regeln berührt, kein neuer Dienst, kein neuer Unterauftragsverarbeiter. Regel 6 und 7 bleiben unberührt, solange Rollen, Datenbanken und Migrationen bleiben (Option 1 und 2). Neue bewegliche Teile: keine; die Startsperre ist eine Prüfung im bestehenden Start.

## Folgen

- **Einfacher:** Markt, Domain und Bon tragen einen Namen ohne bekannten Konflikt; je früher, desto weniger Drucker, Server und Tablets tragen den alten.
- **Schwerer:** Bei Option 1 und 2 bleibt eine dauerhafte Mischung; die Liste „Namen, die bleiben“ in `docs/entwicklung.md` muss gepflegt werden. Sechs Scheiben binden Zeit vor dem Pilot-Start.

## Was Sirat entscheidet

1. Anwaltsprüfung von „flovu“ beauftragen, einschließlich FLOVUE und FLOV.
2. Umfang der internen Namen: Option 1, 2, 2 ohne C oder 3.
3. Briefing nach der Liste oben selbst ändern.

## Wann neu bewerten

- Die Anwaltsprüfung ist negativ oder nennt Auflagen → neuer ADR mit neuem Namen.
- Ein Inhaber von FLOVUE, FLOV oder FLUVO widerspricht oder mahnt ab.
- Bevor die Domain gekauft oder in den ersten Drucker eingetragen wird.
