# 0078 · Website im einen Deployment: Einbindung von `apps/site`, Leseweg der Karte, zwei Repos

- **Status:** angenommen (Sirat, 2026-12-24); offen bleiben der Auslieferungsweg aus Punkt 1 (vor der ersten Auslieferung) und das Einfließen des privaten Repos aus Punkt 3 (vor dem ersten Kunden-Auftritt)
- **Datum:** 2026-12-24
- **Stufe:** [STACK] — setzt den [STACK]-Punkt „Astro, server-gerendert" aus Briefing §4 für die erste Scheibe um; nennt die neuen Abhängigkeiten, die Sirat freigeben muss. Berührt **keine** [FEST]-Entscheidung; eine Variante von Punkt 1 würde ADR 0061 ändern und ist entsprechend markiert.
- **Entschieden von:** Sirat (2026-12-24): eigene Zuordnung Adresse → Restaurant (Punkt 2), Freigabe von `astro` und `@astrojs/node` (Punkt 7). Punkt 1 und Punkt 3 entscheidet er später.

## Anlass

[ADR 0077](0077-website-eine-bestellstrecke-auftritt-je-restaurant.md) hält die fachliche Grenze fest (eine Bestellstrecke, Auftritt je Restaurant). Dieser ADR ist der technische Entwurf, den der `planner` für die erste Scheibe [AP-269](../arbeitspakete/AP-269-website-schaufenster.md) (Schaufenster: `apps/site`, zwei erfundene Beispiel-Auftritte, Karte live aus flovu, kein Bestellen) braucht: Wie läuft Astro im einen Deployment, wie kommt die Website an die Karte, wie wird aus der Adresse das Restaurant, wo liegen Bausteine und Auftritte, und wie kommen öffentliches und privates Repo beim Bauen zusammen.

Rahmen aus dem Bestand:

- `apps/site` ist geplant, aber nicht gebaut (Briefing §5.1).
- Die Modulgrenze prüft dependency-cruiser (`.dependency-cruiser.cjs`): Eine **Oberflächen-App** (alles unter `apps/*` außer `api` und `backup`) darf **nur `@fluvo/schemas`, npm-Pakete und Node-Builtins** importieren — **nicht `@fluvo/core` oder `@fluvo/db`** (Regel `app-allowed-deps`, ADR 0020/0034). Der DB-Zugriff läuft nur über `withTenant` in `apps/api`.
- **Sperre aus ADR 0061 (Türsteher):** Im Betrieb hinter dem Türsteher (Proxy-Betrieb) weist `apps/api` **jede** Anfrage ab, deren **Socket-Adresse** weder die **eine** fest eingestellte Türsteher-Adresse noch Loopback (die Adresse im eigenen Container) ist — 403, vor Drossel und Datenbank (ADR 0061 §1–§3). `FLUVO_TRUSTED_PROXY` ist bewusst **genau eine** IP; Listen, Bereiche und `0.0.0.0` werden beim Start abgewiesen. Ein eigener Container, der die API über das interne Netz direkt ruft, bekäme also 403. Nur der Türsteher und Loopback dürfen mit `apps/api` reden.
- **Bestehendes Vorbild:** `apps/api` liefert heute schon **zwei** browserseitige Apps aus — `web-staff` und `web-operator` — getrennt nach der **rohen `Host`-Kopfzeile** (`apps/api/src/operator/host-split.ts`, Routen-Bedingung `area: 'operator' | 'restaurant'` in `apps/api/src/app.ts`). Gelesen wird die rohe Kopfzeile, nie die von Fastify abgeleitete, die hinter dem Türsteher einer mitgeschickten `X-Forwarded-Host`-Angabe folgen würde (ADR 0061 §7). Der Gast-Browser erreicht `apps/api` durch den Türsteher; die rohe `Host`-Kopfzeile ist die vom Gast aufgerufene Adresse.

Der Türsteher für **Kundendomains** ist eigens zu entscheiden (ADR 0061 „Wann neu bewerten"); Domains sind **nicht** Thema dieses ADR — nur die Tür dafür bleibt offen.

## Entscheidung (Empfehlungen; die markierten Punkte entscheidet Sirat)

`apps/site` wird eine **eigene Oberflächen-App** (server-gerendert mit Astro) und läuft in **derselben Compose-Aufstellung** wie `apps/api`, `apps/backup` und der Türsteher — **ein Deployment** (Regel 1). Die Website liest die Karte **über einen HTTP-Leseweg von `apps/api`**, nicht direkt über Kern oder Datenbank; `withTenant` bleibt allein in `apps/api`. Wegen der Türsteher-Sperre gibt es dafür drei Wege (Punkt 1); empfohlen ist der Weg, der **keine Sicherheitsregel und keinen ADR ändert**. Das Restaurant wird **serverseitig aus der vom Gast aufgerufenen Adresse** abgeleitet, nach dem bestehenden Resolver-Muster (Punkt 2). Gemeinsame Bausteine und erfundene Beispiel-Auftritte liegen im öffentlichen Repo, echte Kunden-Auftritte im privaten; beide werden beim Bauen zusammengeführt, ohne dass die öffentliche Prüfkette privaten Inhalt braucht (Punkt 3).

## 1 · Astro im einen Deployment und der Weg zur Karte

Die Türsteher-Sperre (nur Türsteher und Loopback dürfen `apps/api` erreichen) schließt den naheliegenden Weg „eigener Container ruft die API direkt übers interne Netz" aus. Gegeneinander:

| Weg | Dafür | Dagegen | Ändert Regel/ADR? |
|---|---|---|---|
| **1 · eigener Container `apps/site`, Daten-Aufruf an die API über den Türsteher (empfohlen)** | `apps/site` bleibt eine saubere Oberflächen-App in eigenem Container (wie `apps/backup`), importiert nur `@fluvo/schemas` + `fetch`; der Aufruf tritt über den Türsteher ein, dessen Socket die API als Einzige akzeptiert — 403 wird nicht ausgelöst; der Türsteher kann Kundendomains später gezielt auf diesen Dienst leiten | eine HTTP-Schleife nach außen zum Türsteher und zurück je serverseitigem Seitenaufruf (Latenz, Abhängigkeit vom Türsteher); der öffentliche Karten-Leseweg ist dadurch **von außen erreichbar** (öffentliche Karte, keine Personendaten, gebremst — Punkt 6); Zwischenspeicherung entschärft die Latenz | **nein** |
| 2 · eigener Container `apps/site`, zweite fest eingestellte vertraute Adresse in `apps/api` | direkter interner Aufruf `site → api` ohne Schleife; `apps/site` bleibt saubere Oberfläche | weicht die Kern-Zusage „nur der Türsteher redet mit der API" auf; `FLUVO_TRUSTED_PROXY` ist heute **genau eine** IP, die Start- und Socket-Prüfung müsste eine zweite vertraute Adresse zulassen | **ja — ändert ADR 0061 §1–§3 und die Start-/Socket-Prüfung in `apps/api`; sicherheitsrelevant → braucht Sirats Zustimmung und `security-reviewer`** |
| 3 · Astro im Container von `apps/api`, Aufruf über **Loopback** | Loopback ist für den eigenen Container heute erlaubt (ADR 0061 §3) — kein 403, keine Schleife; folgt dem Vorbild, dass `apps/api` schon zwei Apps je rohem Host ausliefert (`host-split.ts`); der Karten-Leseweg bleibt **intern** (nicht von außen erreichbar) | `apps/site` läuft dann als zweiter Prozess im Container von `apps/api` (zusätzliches bewegliches Teil im Container); damit `app-allowed-deps` gilt, muss `apps/site` die Karte weiter per Loopback-`fetch` holen und nie `core`/`db` importieren; die Auftritte (auch die privaten) dürfen nicht in `apps/api` wandern | **nein**, solange nur die Socket-Prüfung Loopback wie bisher zulässt und `apps/site` eine eigene Oberflächen-App bleibt |
| — verworfen: statisch vorgebaut (SSG) + Dateien | kein Server für die Seite | die Karte wäre eingefroren; „Preisänderung erscheint nach dem Neuladen" (Abnahme S1) ginge nicht | — |
| — verworfen: direkt über Kern/DB mit `withTenant` in `apps/site` | kein HTTP-Sprung | verstößt gegen `app-allowed-deps` **und** „DB-Zugriff nur über `withTenant` in `apps/api`"; neue Ausnahme ohne tragenden Grund | ja (abgelehnt) |

→ **Sirat entscheidet:** Weg 1, 2 oder 3. **Empfehlung in einem Satz:** Weg 1 (eigener Container, Daten über den Türsteher), weil er keine Sicherheitsregel und keinen ADR ändert und `apps/site` eine saubere Oberflächen-App in eigenem Container bleibt; stört die Schleifen-Latenz trotz Zwischenspeicherung, ist Weg 3 (Loopback, mitlaufend) der Rückfall. Weg 2 ist **nicht** empfohlen, weil er die Kern-Zusage des Türstehers aufweicht.

In allen Wegen holt `apps/site` die Karte per `fetch` über HTTP von `apps/api` und importiert nie `@fluvo/core` oder `@fluvo/db`; `withTenant` und RLS bleiben an einer Stelle.

**Zu prüfen bei Weg 1 (Bremsen):** Der Türsteher und `apps/api` bremsen je Absender (ADR 0061 §5). Ruft `apps/site` die API über den Türsteher, ist `apps/site` für beide **ein einziger Absender** — alle Gäste aller Auftritte teilten sich einen Topf. Die Bremse je Gast muss dann vor `apps/site` sitzen, und der Leseweg braucht für diesen einen Absender eine eigene Regel. Ob das ohne Änderung an ADR 0061 geht, klären `planner` und `security-reviewer` vor der Auslieferung. Für S1 ist das nicht nötig: S1 liefert nicht auf den Server aus (AP-269), lokal ruft `apps/site` die API über eine eingestellte Adresse.

## 2 · Aus der aufgerufenen Adresse wird das Restaurant

Bei server-gerenderten Seiten ruft **`apps/site`** die API, nicht der Browser. Deshalb:

- **Wer liest die Adresse des Gasts:** `apps/site` liest die **rohe `Host`-Kopfzeile der eingehenden Browser-Anfrage** (die vom Gast aufgerufene Adresse). Es glaubt keiner mitgeschickten `X-Forwarded-Host`-Angabe (ADR 0061 §7), wie schon `host-split.ts`.
- **Wie sie zur Auflösung kommt:** Der Loopback-/Türsteher-Aufruf von `apps/site` an `apps/api` trägt als `Host` nur die interne Adresse; die Gast-Adresse geht deshalb **ausdrücklich als Parameter** des öffentlichen Karten-Lesewegs mit (im Pfad oder als Query, nicht als vertrauenswürdige Weiterleitungs-Kopfzeile). `apps/api` leitet daraus das Restaurant ab (Resolver, Punkt 2-Muster unten) und liest unter `withTenant`.
- **Ist der Leseweg von außen erreichbar:** In **Weg 1** ja — `apps/site` erreicht ihn über den Türsteher, also ist er öffentlich (öffentliche Karte, keine Personendaten, gebremst, Punkt 6). In **Weg 3** bleibt er **intern** (nur über Loopback). In S1 ruft **kein Browser** den Leseweg direkt (server-gerendert); eine clientseitige Nutzung käme frühestens mit dem Warenkorb (S2) und würde dann eigens entschieden.
- **Unbekannte Adresse → neutrale Fehlseite** (feste Seite, kein Echo von Adresse oder Host, kein Hinweis, ob es das Restaurant gibt).
- **Nichts vom Client glauben:** Das Restaurant steht nie in einem Cookie oder Client-Feld; es wird allein aus der aufgerufenen Adresse serverseitig abgeleitet.

**Auflösung vor dem Tenant-Kontext — nach bestehendem Muster, keine neue Ausnahme:** Für „Token → Tenant" gibt es in `packages/db/src/auth-resolvers.ts` schon Tenant-agnostische Resolver (`resolveDeviceByToken`, `findSessionByToken`, `resolveInvitationByToken`): Sie leiten den Tenant ab, **ohne eine Rolle mit erhöhten Rechten**, die RLS umginge (ADR 0025, Lookup-Modus unter FORCE RLS); alles danach läuft regulär unter `withTenant`. Die Adress-Auflösung folgt genau diesem Muster: ein Resolver `resolveTenantByHost(host)` in `packages/db`, der aus der aufgerufenen Adresse `tenant_id` ableitet, danach alle Karten-Lesungen unter `withTenant`. **Das ist keine neue Ausnahme zu Regel 6**, sondern dasselbe Vorgehen wie bei den Token-Resolvern. Ein Unterschied bleibt: Eine Adresse ist **kein Geheimnis** wie ein 128-Bit-Token. Das passende Vorbild ist deshalb die Zuordnung eines Anrufs über die Agent-ID (`voice_agents`, Migration 0050, `packages/db/src/voice-agent-resolver.ts`): Die Tabelle ist eine Restaurant-Tabelle mit `tenant_id` und erzwungener RLS; eine Lese-Regel gibt genau die Zeile frei, deren Adresse in einer transaktionslokalen Sitzungsvariablen steht, und nur solange kein Restaurant gesetzt ist. Die Laufzeitrolle kann so eine Adresse prüfen, die Tabelle aber nie auflisten. Keine Funktion mit Eigentümer-Rechten, keine Tabelle ohne RLS (`security-reviewer`, 2026-12-24).

- **Adresse vereinheitlichen und prüfen**, bevor nachgeschlagen wird (Kleinschreibung, ohne Port, Länge, erlaubte Zeichen; Vorbild `hostNameOf` und `isPublicHostName` in `apps/api/src/proxy.ts`); eine Adresse gehört über alle Restaurants hinweg höchstens einem Restaurant.
- **Wer Adressen einträgt:** In S1 nur Migration und Seed. Könnte ein Restaurant eine fremde Adresse eintragen, finge es deren Besucher ab. Für Kundendomains (S5) braucht es deshalb einen Nachweis der Inhaberschaft; das entscheidet Sirat mit dem Entwurf zu S5.

- Für S1 kennt die Zuordnung nur **technische Vorschau-Adressen** (je Beispiel-Auftritt eine Unteradresse), ausdrücklich **nicht unter der Hauptadresse der Anmeldung** (AP-268; `security-reviewer` bestätigt). Später (S5) steckt der Domain-Weg nur **weitere Einträge** in dieselbe Zuordnung — Code und Prüfung der Website ändern sich dafür nicht.
- Es gibt ein Betreiber-Verzeichnis der Restaurants (`tenant_directory`, eine Betreiber-Tabelle, ADR 0069). → **Entschieden (Sirat, 2026-12-24):** eine **eigene** Tabelle, nicht das Verzeichnis. **Begründung in einem Satz:** eine eigene, schlanke Zuordnung `host → tenant_id`, die der `resolveTenantByHost`-Resolver liest, getrennt vom Betreiber-Verzeichnis, damit der öffentliche Leseweg nie eine Betreiber-Tabelle anfasst und nicht `withOperator` kreuzt (ADR 0069).

## 3 · Wo Bausteine und Auftritte liegen, zwei Repos, wo der Vertrags-Test läuft

- **Gemeinsame Bausteine** (Karten-Darstellung, später die Bestellstrecke) liegen in `apps/site` im **öffentlichen** Repo und werden von allen Auftritten genutzt.
- **Erfundene Beispiel-Auftritte** liegen ebenfalls im öffentlichen Repo (z. B. `apps/site/auftritte/beispiel-*`). **Echte Kunden-Auftritte** liegen im **privaten zweiten Repo** (E13) — nie im öffentlichen Repo (das Repo ist öffentlich, `.claude/rules/git.md`).
- **Zusammenführung beim Bauen:** Die App liest Auftritte aus einem **konfigurierten Ordner**, der standardmäßig auf die öffentlichen Beispiele zeigt. Im **privaten** Bau wird das private Repo zusätzlich in diesen Ordner gelegt. Die **öffentliche Prüfkette baut nur die Beispiele** und braucht **nie** privaten Inhalt; es bleibt bei **einer Auslieferung** (der Produktions-Bau nimmt beide Quellen).
- **Vertrags-Test:** als **gemeinsames, öffentliches** Prüfgerüst in `apps/site` — es läuft über **jeden vorhandenen** Auftritt. In der öffentlichen Prüfkette prüft es die Beispiele; im privaten Bau dieselbe Prüfung über die echten Auftritte.

→ **Sirat entscheidet:** wie das private Repo technisch einfließt — als in den Ordner ausgecheckter Unterbaum, als Git-Submodul oder als privates Paket. **Empfehlung in einem Satz:** ein beim Bauen in den konfigurierten Ordner ausgecheckter Unterbaum (kein Submodul, keine Paket-Registry), weil das am wenigsten bewegliche Teile hat und die öffentliche Prüfkette ihn schlicht nicht sieht.

## 4 · Verhältnis zu „Fokus" (ADR 0032)

- Kunden-Auftritte tragen die **Marke des Restaurants**, nicht das flovu-Aussehen „Fokus". „Fokus" bleibt für flovus **eigene** Oberflächen (`web-staff`, `web-operator`).
- **Gemeinsam gilt trotzdem:** die **Barrierefreiheit** und der **Baustein-Vertrag** der Bestellstrecke (gleiches Verhalten und gleicher Aufbau überall).
- **Markenwerte je Auftritt — kein bestehendes Schema:** `packages/schemas/src/theme.ts` trägt **nur** `ThemeChoiceSchema` (`auto`/`light`/`dark`) — die Hell-/Dunkel-Wahl eines Geräts, **nicht** Farben, Schriften oder Bildwelt eines Restaurants. Die früher behauptete „Werte-Mechanik mit `theme.ts`" gibt es so nicht. Weil der Auftritt **Code** ist (ADR 0077), liegen die Markenwerte je Auftritt als **CSS-Variablen/Token im Auftritt-Code selbst** (nach dem Vorbild von `tokens.css` aus „Fokus"), nicht in einem Schema und nicht in der Datenbank. S1 braucht dafür nur eine **Konvention**: Die gemeinsamen Bausteine lesen die Werte aus CSS-Variablen, die jeder Auftritt setzt; es entsteht **kein** neues Zod-Schema.

## 5 · Karten-Leseweg mit Kategorien, Größen, Extras, Allergenen (Q37)

Es gibt schon einen reichen Leseweg: `readOrderingMenu` (`packages/core/src/ordering-menu.ts`) mit der Antwortform `OrderingMenuSchema` (`packages/schemas/src/http/menu-reads.ts`), ausgeliefert über `GET /api/menu`. Er liefert Kategorien, Größen mit Preis, Extras, „Ohne"-Zutaten und Wahlgruppen, lässt Archiviertes weg und zeigt „momentan aus". Für die Website fehlen zwei Dinge: Der Weg liegt **hinter der Anmeldung**, und er liefert bewusst **keine Allergene und keine Beschreibung** (Q17). Die Website bekommt deshalb eine **eigene öffentliche Antwortform**, gefüllt aus demselben Leseweg (eine Karten-Wahrheit) und **nur so weit S1 es braucht (Anzeigen, kein Auswählen)**:

- **Kategorien** mit Reihenfolge → je Kategorie **Artikel** (Name, Beschreibung, Allergene/Zusatzstoffe, Verfügbarkeit) → je Artikel **Varianten/Größen** mit Preis und **Extras** mit Aufpreis je Größe.
- **Archivierte** Artikel/Optionen erscheinen **nicht** (Filter `archived_at is null`, FA-12). **„Momentan aus"** (`available=false`) wird geliefert und als solches angezeigt, bleibt aber bis zum Einschalten so (FA-12, kein automatisches Zurücksetzen).
- Die eine Karten-Wahrheit bleibt die API (Regel 9). Das Auswählen/Rechnen (Preis, „Ohne"-Ausgleich, Warenkorb) ist **nicht** Teil von S1; es kommt mit der Bestellstrecke (S2) und rechnet immer im Server.

## 6 · Sicherheit des Lesewegs

- **Unauthentifiziert und nur lesend** (GET). Keine Personendaten im Spiel — die Karte ist betriebliches Stammdatum (Datenklasse c, `fluvo-compliance`); trotzdem gilt Regel 8 (keine Personendaten in Logs/URLs).
- **Keine internen Felder** nach außen: keine `tenant_id`, keine archivierten Zeilen, keine internen Zustände oder Ids über das zum Anzeigen Nötige hinaus. Die Antwortform ist ein eigenes Zod-Schema in `packages/schemas` (eine Definition je Datenform), getrennt von den internen Lese-Typen.
- **Bremsen:** grob am Türsteher je Adresse (ADR 0061 §5) — greift bei Weg 1, weil der Verkehr über den Türsteher läuft — **und** fein in `apps/api` je Adresse/Host nach dem Muster aus ADR 0036 (gekennzeichnete Startwerte, am Testserver nachzustellen).
- **Kopfzeilen eng:** Sicherheits-Header und CSP wie in `apps/api` (`apps/api/src/plugins/security-headers.ts`); **keine externen Schriften, keine Tracker** (`fluvo-compliance`). CORS eng. Öffentliche Zwischenspeicherung (Cache) erlaubt, da keine Personendaten — entschärft die Schleife aus Weg 1.
- **Fehlerseiten** ohne Echo von Adresse, Host oder internen Angaben (wie die neutrale Fehlseite in Punkt 2).

## 7 · Neue Abhängigkeiten (brauchen Sirats Zustimmung)

Briefing §4 nennt Astro bereits als [STACK]; die konkreten Pakete sind dennoch neue Abhängigkeiten (Regel „neue Abhängigkeit nur mit Rückfrage"):

- **`astro`** — das Website-Gerüst (server-gerendert).
- **`@astrojs/node`** — der Node-Adapter, der Astro server-rendern lässt (Weg 1 als eigener Prozess; Weg 3 als Prozess im Container von `apps/api`).

Kein neuer HTTP-Client: der Aufruf an `apps/api` nutzt das eingebaute `fetch`. Kein Caddy/On-Demand-TLS und keine Domain-Pakete hier — die kommen mit dem Türsteher-ADR für Kundendomains (S5). **Kein neuer Unterauftragsverarbeiter** in S1: `apps/site` läuft auf flovus Server und ruft nur `apps/api`; es sendet nichts nach außen.

→ **Freigegeben (Sirat, 2026-12-24):** `astro` und `@astrojs/node`.

## Prüfung gegen die zehn Regeln

| Regel | Ergebnis |
|---|---|
| 1 · ein Monolith | eingehalten — `apps/site` ist ein weiterer Dienst **derselben** Compose-Aufstellung, keine zweite Datenbank, kein zweites Deployment; es liest nur `apps/api`. |
| 2 · Modulgrenze | eingehalten — `apps/site` ist Oberfläche, importiert nur `@fluvo/schemas` + npm (`app-allowed-deps`), nie `core`/`db`/ein Modul; die Karte kommt per `fetch`. |
| 3 · ein Eingang | eingehalten — S1 hat keinen Schreibweg; Bestellen kommt in S2 über `createOrder`, Kanal `website`. |
| 4 · Zustandsmaschine im Kern | nicht berührt in S1 (kein Bestellen). |
| 5 · Gehirn vs. Hände | nicht berührt — kein LLM; Preise rechnet der Server (ab S2). |
| 6 · Mandantentrennung | eingehalten — Adresse → Restaurant über einen Tenant-agnostischen Resolver nach dem Muster der Token-Resolver (ADR 0025), **ohne** erhöhte Rolle; danach alles unter `withTenant`; Zwei-Tenant-Test; RLS auf den Karten-Tabellen gilt weiter. Keine neue Ausnahme. |
| 7 · Event-Log unveränderlich | nicht berührt — nur Lesen. |
| 8 · keine Personendaten in Logs/URLs | eingehalten — Karte ohne Personenbezug; Fehlseiten und Logs ohne Echo von Host/Adresse. |
| 9 · eine Speisekarte | eingehalten — die Website liest dieselbe Karte über die API; keine zweite Kopie (Kern von ADR 0077). |
| 10 · Anbieter hinter Adaptern | nicht berührt in S1; Zahlung/Druck/Domain kommen in eigenen ADRs hinter Adaptern. |

Barrierefrei nach **WCAG 2.1 AA** (Briefing §6); der Skill `fluvo-accessibility` prüft nach **WCAG 2.2 AA**, das 2.1 einschließt.

## Folgen

- **Einfacher:** die Website bleibt eine saubere Oberfläche ohne DB-Zugang; `withTenant` an einem Ort; die Adress-Auflösung folgt dem bestehenden Resolver-Muster ohne neue Ausnahme; S5 (Domains) steckt nur Einträge dazu; die öffentliche Prüfkette braucht nie privaten Inhalt.
- **Schwerer:** ein Dienst mehr in der Aufstellung; ein neuer Leseweg mit eigener Bremse und eigenem Antwortschema; zwei Repos beim Bauen zusammenzuführen; bei Weg 1 eine Schleife über den Türsteher je Seitenaufruf (durch Cache entschärft).
- **Nachzuziehen** (durch `doc-updater`, erst nach Annahme): Q37 als mit der Website begonnen; `ist.md`/`ziel.md` um `apps/site` als eigenen Dienst; die neuen Pakete in der betroffenen `package.json` (Merge-Stufe „hoch", Sirat sieht den PR an). Fällt die Wahl auf Weg 2, zusätzlich ein Nachtrag zu ADR 0061 (zweite vertraute Adresse) mit `security-reviewer`.

## Wann neu bewerten

- Die **Schleifen-Latenz** aus Weg 1 stört am Testserver trotz Cache → Weg 3 (Loopback, mitlaufend) prüfen.
- Der **Bestell-Eingang** kommt (S2): öffentlicher Schreibweg, Kanal `website`, Idempotenz und Missbrauchsgrenzen, clientseitige Aufrufe des Lesewegs — eigener Entwurf; der Leseweg-Rahmen hier bleibt.
- **Kundendomains** kommen (S5): Türsteher für Kundendomains eigens entscheiden (ob ein oder zwei Türsteher, On-Demand-TLS); nur die Adress-Auflösung bekommt Einträge dazu.
- Die Zahl der Auftritte macht den **ausgecheckten Unterbaum** unhandlich → Einfließen des privaten Repos neu entscheiden (Punkt 3).

## Was nicht geklärt ist

- Die genaue Form des Vorschau-Adressschemas für S1 (nur „nicht unter der Hauptadresse der Anmeldung" steht fest) — mit dem `planner` und `security-reviewer`.
- Der genaue RLS-Weg, der die Zuordnungszeile `host → tenant_id` für `resolveTenantByHost` freigibt, da eine Adresse kein Geheimnis ist (Punkt 2) — mit `security-reviewer`.
- Ob die Adress-Auflösung eine eigene Tabelle wird oder an `tenant_directory` anknüpft (Punkt 2, Sirat).
- Wie das private Repo technisch einfließt (Punkt 3, Sirat).
- Impressums-/Datenschutz-Felder im Datenmodell hängen an der Anwaltsauskunft (ADR 0077 Punkt 2); nicht hier entschieden.
