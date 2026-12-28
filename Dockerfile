# Image des fluvo-Servers samt gebauter Tablet-App (ADR 0059 Frage 3). Drei Ziele:
#   app     der Server, so läuft er im Betrieb, samt Betreiber-App und Konto-Befehl des Betreiber-Bereichs, dazu die
#           drei Befehle der Telefon-KI, die Retell rufen
#   ops     Laufzeit-Pakete wie app, dazu Migrationen und die Betreiber-Skripte samt Umbau-Läufer — für
#           kurzlebige Umbau- und Betreiber-Container (ADR 0059 Fragen 7 und 10, ADR 0064); keine
#           Entwicklungswerkzeuge: der Umbau-Läufer nutzt den Migrator aus drizzle-orm, nicht drizzle-kit.
#           Kein eigener Startbefehl: es erbt Entrypoint und `CMD ["node"]` der Basis, der Befehl kommt
#           beim Start mit
#   backup  der Sicherungs-Container (ADR 0062): Abzug, Verschließen, Probe, Ablage, Zeitplan
#
# Der Server läuft wie lokal direkt aus den TypeScript-Quellen (Typ-Entfernen von Node plus Lader in
# apps/api/demo). Node entfernt Typen nicht unter node_modules: Die Workspace-Pakete liegen deshalb als
# echte Ordner unter /app/packages und sind nur per pnpm-Symlink erreichbar — darum kein `pnpm deploy`.
#
# Im Image stehen keine Geheimnisse, keine Zugangsdaten und kein Port: Alles kommt beim Start aus der
# Umgebung des Servers, die Start-Prüfung nennt fehlende Felder nur beim Namen.
#
# Ohne `# syntax=`-Zeile: Der in Docker eingebaute Auswerter kann `RUN --mount=type=cache`, und ein
# nachgeladener Auswerter wäre ein weiteres, nicht gepinntes Teil im Bau.

# Fremde Images nur hier, mit Tag und Digest: So bekommt jeder Bau dieselbe Basis. Wörtlich in `FROM` statt hinter
# einem `ARG`, weil Dependabot nur diese Form liest und sonst keine neue Fassung vorschlägt. Node mit voller
# Fassung, damit der Vorschlag sie nennt.
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS node-base
# Dasselbe Datenbank-Image wie in docker-compose.yml: pg_dump und pg_restore des Sicherungs-Containers
# passen so genau zur Version des Servers (tools/pin-check gleicht ab).
FROM postgis/postgis:17-3.5@sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6 AS postgis-base

# --- pnpm in der Version aus `packageManager` und alle Workspace-Manifeste --------------------------
FROM node-base AS manifests
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Jedes Workspace-Paket einzeln. Fehlt hier ein neues, bleibt der Bau grün, aber das Paket fehlt in der
# Installation; tools/image-check/dockerfile-manifests.test.mjs (Teil von `pnpm check`) meldet das.
COPY apps/api/package.json apps/api/
COPY apps/backup/package.json apps/backup/
COPY apps/web-staff/package.json apps/web-staff/
COPY apps/web-operator/package.json apps/web-operator/
# Die Website (ADR 0078) kommt in kein Image: Ob sie ein eigenes Ziel bekommt oder im Server mitläuft, ist offen
# (Punkt 1). Ihr Manifest steht hier, damit die Installation zur Lock-Datei passt; die Stufe deps lädt damit auch ihre
# Pakete, von denen nur die gebauten Apps weiterkommen. Die Ziele löschen den Ordner wieder.
COPY apps/site/package.json apps/site/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/schemas/package.json packages/schemas/
COPY packages/modules/printing/package.json packages/modules/printing/
COPY packages/modules/voice/package.json packages/modules/voice/
COPY tools/osm-streets/package.json tools/osm-streets/
COPY tools/onboard-sheet/package.json tools/onboard-sheet/
COPY tools/voice-bench/package.json tools/voice-bench/

# --- alle Abhängigkeiten (nur für den Bau der Tablet-App) -------------------------------------------
FROM manifests AS deps
RUN --mount=type=cache,id=fluvo-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --package-import-method copy

# --- Tablet-App bauen ------------------------------------------------------------------------------
FROM deps AS web-build
COPY tsconfig.base.json ./
COPY packages/schemas/src packages/schemas/src
COPY apps/web-staff/index.html apps/web-staff/vite.config.ts apps/web-staff/tsconfig.json apps/web-staff/
COPY apps/web-staff/src apps/web-staff/src
COPY apps/web-staff/public apps/web-staff/public
COPY docs/konzept/oberflaechen/design-system/tokens.css docs/konzept/oberflaechen/design-system/bausteine.css docs/konzept/oberflaechen/design-system/
# Ohne Git im Bau zeigt die App sonst `dev` als Fassung.
ARG FLOVU_APP_VERSION=
# Ab hier braucht kein Schritt mehr das Netz: Die Installation ist abgeschlossen.
RUN --network=none FLOVU_APP_VERSION="${FLOVU_APP_VERSION}" pnpm --filter @fluvo/web-staff build

# --- Betreiber-App bauen (ADR 0071): keine PWA, nur Seite und Bündel; kein Service Worker, kein Manifest ---------
FROM deps AS web-operator-build
COPY tsconfig.base.json ./
COPY packages/schemas/src packages/schemas/src
COPY apps/web-operator/index.html apps/web-operator/vite.config.ts apps/web-operator/tsconfig.json apps/web-operator/
COPY apps/web-operator/src apps/web-operator/src
COPY docs/konzept/oberflaechen/design-system/tokens.css docs/konzept/oberflaechen/design-system/bausteine.css docs/konzept/oberflaechen/design-system/
RUN --network=none pnpm --filter @fluvo/web-operator build

# --- nur Laufzeit-Abhängigkeiten des Servers -------------------------------------------------------
FROM manifests AS prod-deps
RUN --mount=type=cache,id=fluvo-pnpm-store,target=/pnpm/store \
    pnpm --filter "@fluvo/api..." install --prod --frozen-lockfile --store-dir /pnpm/store --package-import-method copy

# --- Dateien des Programm-Images zusammenstellen ---------------------------------------------------
FROM prod-deps AS app-files
COPY packages packages
COPY apps/api/src apps/api/src
COPY apps/api/demo/enable-ts.mjs apps/api/demo/ts-extension-resolver.mjs apps/api/demo/
# Der Konto-Befehl des Betreiber-Bereichs läuft im laufenden Programm-Container (ADR 0071 Punkt 7): nur er und was er
# aus seinem Ordner lädt, kein weiteres Betreiber-Skript (tools/image-check/operator-command-image.test.mjs).
# ops-output.ts braucht er auch; die Datei kopiert der Block der Telefon-KI weiter unten, nur einmal.
COPY apps/api/ops/operator-account.ts apps/api/ops/operator-account-args.ts apps/api/ops/operator-account-ports.ts \
     apps/api/ops/operator-account-run.ts apps/api/ops/operator-account-terminal.ts \
     apps/api/ops/
COPY --from=web-build /app/apps/web-staff/dist apps/web-staff/dist
# Die Betreiber-App liefert nur der laufende Server aus, nicht das Umbau-Image.
COPY --from=web-operator-build /app/apps/web-operator/dist apps/web-operator/dist
# Nur die drei Befehle der Telefon-KI, die Retell rufen: Der Betreiber-Container hat keinen Ausgang ins Internet.
# Die Liste steht auch in tools/image-check/image-check.mjs (VOICE_AGENT_COMMAND_FILES); ein Test hält beide gleich.
COPY apps/api/ops/local-database.ts \
    apps/api/ops/ops-output.ts \
    apps/api/ops/ops-process.ts \
    apps/api/ops/publish-voice-agent-args.ts \
    apps/api/ops/publish-voice-agent-write.ts \
    apps/api/ops/publish-voice-agent.ts \
    apps/api/ops/restore-voice-agent-write.ts \
    apps/api/ops/restore-voice-agent.ts \
    apps/api/ops/run-publish-voice-agent.ts \
    apps/api/ops/run-restore-voice-agent.ts \
    apps/api/ops/run-sync-voice-agent.ts \
    apps/api/ops/sync-voice-agent-args.ts \
    apps/api/ops/sync-voice-agent-write.ts \
    apps/api/ops/sync-voice-agent.ts \
    apps/api/ops/voice-admin-config.ts \
    apps/api/ops/
# Migrationen gehören nur ins Umbau-Image; Werkzeug-Manifeste braucht der Server nicht. Nur das Journal
# der Migrationen bleibt: Der Server vergleicht damit beim Start den Stand der Datenbank (ADR 0064).
# Alles gehört root und ist für andere nur lesbar: Der Prozess kann sein eigenes Programm nicht ändern.
# Testordner fremder Pakete lädt der Server nie; sie bringen Archive und Testdaten mit.
# Der Sicherungs-Container hat sein eigenes Ziel; sein Manifest braucht der Server nicht, ebenso wenig das der Website.
RUN --network=none mv packages/db/migrations/meta/_journal.json /tmp/_journal.json \
    && rm -rf packages/db/migrations packages/db/drizzle.config.ts tools apps/backup apps/site \
    && mkdir -p packages/db/migrations/meta \
    && mv /tmp/_journal.json packages/db/migrations/meta/_journal.json \
    && find /app/node_modules/.pnpm -type d \
        \( -name test -o -name tests -o -name __tests__ -o -name __fixtures__ -o -name fixtures \) \
        -prune -exec rm -rf {} + \
    && chmod -R a-x,a+rX,u+w,go-w /app

# --- Dateien des Umbau-Images zusammenstellen ------------------------------------------------------
# Auf der Installation nur mit Laufzeit-Paketen, wie das Ziel app: Der Umbau-Läufer braucht kein Werkzeug.
FROM prod-deps AS ops-files
COPY packages packages
COPY apps/api/src apps/api/src
COPY apps/api/ops apps/api/ops
COPY apps/api/demo/enable-ts.mjs apps/api/demo/ts-extension-resolver.mjs apps/api/demo/
COPY --from=web-build /app/apps/web-staff/dist apps/web-staff/dist
# Die Einstellung von drizzle-kit braucht der Umbau-Läufer nicht. Rechte wie im Ziel app normalisiert, damit
# ein Bau unter Windows und Linux dasselbe ergibt; ausführbar ist nichts unter /app.
RUN --network=none rm -rf tools apps/backup apps/site packages/db/drizzle.config.ts \
    && find /app/node_modules/.pnpm -type d \
        \( -name test -o -name tests -o -name __tests__ -o -name __fixtures__ -o -name fixtures \) \
        -prune -exec rm -rf {} + \
    && chmod -R a-x,a+rX,u+w,go-w /app

# --- nur Laufzeit-Abhängigkeiten des Sicherungs-Containers -----------------------------------------
FROM manifests AS backup-deps
RUN --mount=type=cache,id=fluvo-pnpm-store,target=/pnpm/store \
    pnpm --filter "@fluvo/backup..." install --prod --frozen-lockfile --store-dir /pnpm/store --package-import-method copy

# --- Dateien des Sicherungs-Images zusammenstellen -------------------------------------------------
FROM backup-deps AS backup-files
COPY apps/backup/src apps/backup/src
# Nur das Sicherungsprogramm: keine Manifeste der übrigen Pakete, keine Testordner fremder Pakete.
RUN --network=none rm -rf packages tools apps/api apps/web-staff apps/web-operator apps/site \
    && find /app/node_modules/.pnpm -type d \
        \( -name test -o -name tests -o -name __tests__ -o -name __fixtures__ -o -name fixtures \) \
        -prune -exec rm -rf {} + \
    && chmod -R a-x,a+rX,u+w,go-w /app

# --- Ziel backup ------------------------------------------------------------------------------------
# Basis ist das Datenbank-Image (Werkzeuge in Server-Version), Node kommt aus dem gepinnten Node-Image.
# `age` aus den Debian-Paketquellen der Basis mit festgeschriebener Version; die Paketquelle von
# PostgreSQL für diese Debian-Fassung gibt es nicht mehr, sie bleibt beim Bau außen vor. Im Image
# stehen keine Schlüssel und keine Zugangsdaten, auch nicht der öffentliche Schlüssel.
FROM postgis-base AS backup
RUN rm -f /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends age=1.0.0~rc1-2+b3 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o postgres -g postgres -m 700 /backups
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
WORKDIR /app
COPY --from=backup-files /app /app
# Der Nutzer des Datenbank-Images; er besitzt im Container nichts außer dem Sicherungsordner /backups
# (nur für ihn lesbar; ein neues Volume an dieser Stelle übernimmt Besitz und Rechte).
USER postgres
# Kein Port, keine Route. `serve` ist der Zeitplan, `once` die Sicherung vor einem Deploy.
ENTRYPOINT ["node", "apps/backup/src/main.ts"]
CMD ["serve"]

# --- Ziel ops ---------------------------------------------------------------------------------------
FROM node-base AS ops
ENV NODE_ENV=production
WORKDIR /app
COPY --from=ops-files /app /app
USER node

# --- Ziel app (Standard, deshalb zuletzt) -----------------------------------------------------------
FROM node-base AS app
ENV NODE_ENV=production
# Der Server braucht keinen Paketmanager; im Betrieb lüde er nur fremden Code nach.
RUN --network=none rm -rf \
        /usr/local/lib/node_modules/npm \
        /usr/local/lib/node_modules/corepack \
        /opt/yarn-* \
    && rm -f \
        /usr/local/bin/npm \
        /usr/local/bin/npx \
        /usr/local/bin/corepack \
        /usr/local/bin/yarn \
        /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=app-files /app /app
# Der Server kennt seine Fassung (Meldeweg, ADR 0060); dieselbe Kennung wie die gebaute Tablet-App.
ARG FLOVU_APP_VERSION=
ENV FLOVU_APP_VERSION=${FLOVU_APP_VERSION}
USER node
# Node selbst ist PID 1 und beendet sich auf SIGTERM über den eigenen Handler in server.ts (Exit-Code 0).
CMD ["node", "--import", "./apps/api/demo/enable-ts.mjs", "apps/api/src/server.ts"]
