# Vorführung am Gerät — Server mit HTTPS im lokalen Netz

Stand: 2026-10-19 · AP-062 · [ADR 0035](decisions/0035-betriebsschale-auslieferung-https-csp-logger.md)

Diese Anleitung bringt die flovu-App auf ein Tablet oder einen Touch-Laptop: Der Entwicklungsrechner startet den echten Server, das Gerät öffnet eine HTTPS-Adresse im selben WLAN. HTTPS ist nötig, weil das Anmelde-Cookie nur über eine sichere Verbindung gesetzt wird und sich der Service Worker nur dort registriert.

Nichts davon geht ins Internet. Das Zertifikat erzeugt `mkcert` auf deinem Rechner; nur deine Geräte vertrauen ihm.

## 1. Einmalig: mkcert einrichten (macht Sirat selbst)

Diese Schritte ändern den Zertifikatsspeicher von Windows. Deshalb führst du sie selbst aus, Claude macht das nicht.

```powershell
winget install FiloSottile.mkcert
mkcert -install
```

`mkcert -install` legt eine eigene Stammzertifizierungsstelle an und fragt Windows, ob ihr vertraut werden soll — mit **Ja** bestätigen.

> Die Datei `rootCA-key.pem` im Ordner aus `mkcert -CAROOT` ist der Schlüssel dieser Stelle. Nie weitergeben, nie ins Repo, nie auf ein anderes Gerät kopieren.

## 2. Einmalig: Zertifikat für den Server erzeugen

Zuerst die Adresse des Rechners im WLAN herausfinden: `ipconfig` → „IPv4-Adresse“ des WLAN-Adapters (z. B. `192.168.178.23`).

Das Zertifikat kommt in einen Ordner **außerhalb** des Repos:

```powershell
mkdir $HOME\.fluvo-certs
cd $HOME\.fluvo-certs
mkcert -cert-file fluvo.pem -key-file fluvo-key.pem localhost 127.0.0.1 192.168.178.23
```

Die letzte Adresse ist deine IPv4-Adresse aus `ipconfig`. Ändert der Router sie später, das Zertifikat mit der neuen Adresse neu erzeugen.

## 3. Einmalig: `.env` ergänzen

In der lokalen `.env` im Repo-Wurzelordner (nie eingecheckt) diese Zeilen ergänzen:

```
FLOVU_HOST=192.168.178.23
FLOVU_PORT=8443
FLOVU_TLS_CERT_FILE=C:\Users\<du>\.fluvo-certs\fluvo.pem
FLOVU_TLS_KEY_FILE=C:\Users\<du>\.fluvo-certs\fluvo-key.pem
```

| Variable | Bedeutung | Standard |
|---|---|---|
| `FLOVU_HOST` | Adresse, auf der der Server lauscht. Ohne TLS-Dateien ist nur `127.0.0.1`, `::1` oder `localhost` erlaubt — sonst bricht der Start ab. | `127.0.0.1` |
| `FLOVU_PORT` | Port | `3000` |
| `FLOVU_TLS_CERT_FILE`, `FLOVU_TLS_KEY_FILE` | Zertifikat und Schlüssel aus Schritt 2 — beide oder keiner | — (ohne: Klartext nur auf diesem Rechner) |
| `FLOVU_LOG_LEVEL` | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info` |
| `FLOVU_STATIC_DIR` | Ordner der gebauten App | `apps/web-staff/dist` |
| `FLOVU_OPERATOR_STATIC_DIR` | Ordner der gebauten Betreiber-App; gebraucht nur, wenn der Betreiber-Bereich an ist ([ADR 0071](decisions/0071-betreiber-zugang.md)) | `apps/web-operator/dist` |
| `FLOVU_TRANSPORT` | `direct` (wie oben) oder `proxy`: flovu hinter dem Türsteher, Klartext nur im internen Netz ([ADR 0061](decisions/0061-betrieb-hinter-dem-tuersteher.md)). Für die Vorführung am Tablet nicht setzen. | `direct` |
| `FLOVU_TRUSTED_PROXY` | Nur mit `proxy`: genau eine IP-Adresse des Türstehers. Nur ihm glaubt flovu die Absender-Adresse; außer ihm und Loopback wird jede Anfrage mit 403 abgewiesen. | — |
| `FLOVU_PUBLIC_HOST` | Nur mit `proxy`, dort Pflicht: der Rechnername des Servers, klein geschrieben, ohne Port und Pfad. Test und Produktion liegen unter derselben Domain; flovu beantwortet nur Anfragen an genau diesen Namen (sonst 421), außer der Sonde `/api/health` über Loopback. | — |
| `FLOVU_ERROR_REPORT_MODE` | Fehler-Meldeweg ([ADR 0060](decisions/0060-fehler-meldeweg-ohne-sentry.md)): `log` (nur Protokoll) oder `watcher` (zusätzlich Nachricht an den Wächter) | `log` |
| `FLOVU_ERROR_REPORT_URL` | Melde-Adresse beim Wächter, nur `https`, ein Geheimnis — Pflicht bei `watcher` | — |
| `FLOVU_ERROR_REPORT_CONTENT` | `technical` (feste technische Kennungen) oder `status_only` (nur Status und Zeit) | `technical` |
| `FLOVU_ERROR_REPORT_RESET_URL` | Ping-Adresse ohne `/fail`, ein Geheimnis: stellt den Wächter nach jeder angenommenen Meldung wieder scharf; nur mit `watcher` | — |
| `FLOVU_ERROR_REPORT_HEARTBEAT_URL` | Ping-Adresse eines eigenen Eintrags, ein Geheimnis: tägliches Lebenszeichen, solange der Meldeweg klappt; nur mit `watcher` und Reset-Adresse | — |
| `FLOVU_ERROR_REPORT_HOSTS` | Erlaubte Rechnernamen für die Adressen des Meldewegs, kommagetrennt, exakt verglichen; nur für Tests und Attrappen ändern | `hc-ping.com` |
| `FLOVU_APP_VERSION`, `FLOVU_PREVIOUS_APP_VERSION` | Fassung des Servers und die vorige; nur diese Fassungen nimmt der Meldeweg von Geräten an | `dev` / — |

Die Datenbank-Variablen (`PGHOST`, `PGDATABASE` …) stehen schon in der `.env` (siehe [entwicklung.md](entwicklung.md) §2). Lieber die eigene WLAN-Adresse als `0.0.0.0` eintragen: `0.0.0.0` lauscht auf allen Netzen, auch in einem fremden WLAN.

## 4. Das Vorführgerät dem Zertifikat vertrauen lassen

**Derselbe Rechner** (Server und Browser auf einem Gerät): nichts zu tun — `mkcert -install` hat das erledigt. Adresse: `https://localhost:8443`.

**Zweites Gerät im selben WLAN:** Die Datei `rootCA.pem` (nicht `rootCA-key.pem`!) aus dem Ordner von `mkcert -CAROOT` auf das Gerät bringen, z. B. per USB-Stick.

- **Windows-Laptop:** Doppelklick auf die Datei → „Zertifikat installieren“ → „Aktueller Benutzer“ → „Alle Zertifikate in folgendem Speicher speichern“ → **Vertrauenswürdige Stammzertifizierungsstellen** → Fertig stellen. Danach den Browser neu starten.
- **Android-Tablet:** Einstellungen → Sicherheit → Weitere Sicherheitseinstellungen → Von Gerätespeicher installieren → **CA-Zertifikat** (Wortlaut je nach Hersteller etwas anders).

Adresse auf dem zweiten Gerät: `https://192.168.178.23:8443` (deine Adresse).

## 5. Jedes Mal: Testdaten und Server starten

```powershell
pnpm db:up
pnpm seed
pnpm serve
```

- **`pnpm seed` setzt die lokale Entwicklungs-Datenbank zurück** und legt ein erfundenes Restaurant an: Karte mit Nummern, Größen und Extras, Liefergebiet mit Straßen, Öffnungszeiten (täglich), drei Personen mit PIN, ein Annahme-Gerät und sechs Bestellungen auf dem heutigen Geschäftstag. Die Ausgabe zeigt die PINs und **einmalig das Geräte-Token** — gespeichert ist davon nur der Hash.
- **`pnpm serve`** baut die App und startet den Server. Die erste Zeile nennt die Adresse: `Server listening at https://…`.
- Beim ersten Start fragt die Windows-Firewall, ob Node.js Zugriff bekommt: **nur „Private Netzwerke“** anhaken, das musst du selbst bestätigen.

Beenden mit `Strg+C`.

**Was du siehst:** die Annahme, ausgeliefert vom echten Server. Anmelden mit Person antippen und PIN; die PINs nennt die Ausgabe von `pnpm seed`.

## 6. Ende-zu-Ende-Tests

Einmalig den Test-Browser holen: `pnpm exec playwright install chromium`.

```powershell
pnpm test:e2e
```

Der Test setzt die Testdaten neu, startet den Server **ohne TLS auf `127.0.0.1:4178`** (anderer Port mit `FLOVU_E2E_PORT`, siehe `docs/entwicklung.md`) und prüft im echten Browser: App lädt, Sicherheitsregeln (CSP) ohne Verstoß, keine Konsolenfehler, Service Worker registriert, Barrierefreiheit nach axe. Er läuft **neben** `pnpm check` und ist vor „fertig“ Pflicht (ADR 0035). Achtung: Auch er setzt die Entwicklungs-Datenbank zurück. Er läuft immer mit eingeschaltetem Betreiber-Bereich; dafür braucht die `.env` `FLOVU_OPERATOR_USER`, `FLOVU_OPERATOR_PASSWORD` und `FLOVU_OPERATOR_TOTP_KEY` (siehe `docs/entwicklung.md`).

## 7. Wenn etwas klemmt

| Bild | Ursache und Abhilfe |
|---|---|
| Start bricht ab: „Server-Umgebung ungueltig (pruefe: FLOVU_HOST …)“ | WLAN-Adresse als Host, aber keine TLS-Dateien gesetzt — Schritt 3. |
| „… pruefe: FLOVU_TLS_KEY_FILE“ | Nur eine der beiden TLS-Variablen gesetzt. |
| „Gebaute Staff-App fehlt“ | Server direkt ohne Build gestartet — `pnpm serve` baut vorher. |
| Browser: „Verbindung ist nicht privat“ | Gerät vertraut der Stammstelle nicht (Schritt 4), oder die Adresse fehlt im Zertifikat (Schritt 2 neu). |
| Zweites Gerät erreicht nichts | Nicht im selben WLAN, Gast-WLAN (Geräte dort oft getrennt) oder Firewall nicht freigegeben. |
| `pnpm seed`: „DB nicht erreichbar“ | `pnpm db:up` vergessen oder Docker Desktop läuft nicht. |
