// `pnpm check:server` — prüft die Server-Aufstellung aus deploy/server ohne sie zu starten: Docker Compose
// löst die Datei auf (`config`, braucht keinen laufenden Docker-Dienst), dann laufen die reinen Prüfungen
// aus server-check.mjs über das Ergebnis, pg_hba, den Türsteher, die Host-Dateien und die Beispiel-
// Geheimnisdateien. Nicht Teil von `pnpm check`: braucht die Docker-Kommandozeile.
//
// Die Umgebung für Compose ist erfunden und erkennbar unecht: eigene Images als Platzhalter mit Digest,
// Geheimnisse aus deploy/server/secrets.example (nur Namen, keine Werte). Werte aus der eigenen Umgebung
// (FLOVU_* und die alten FLUVO_*, PG*, COMPOSE_*, DOCKER_*) bleiben außen vor, damit das Ergebnis auf jedem Rechner gleich ist.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { docker, withoutDockerOverrides } from '../image-check/docker.mjs';
import { TRAEFIK_IMAGE } from '../proxy-check/proxy-check.mjs';
import {
  composeFindings,
  daemonJsonFindings,
  deployFiles,
  domainBindingFindings,
  hostNameFindings,
  journaldFindings,
  legacyNameFindings,
  operatorAllowComposeFindings,
  operatorRouteFindings,
  pgHbaFindings,
  postgisImageFromDockerfile,
  secretsExampleFindings,
  serverDynamicFindings,
  serverTraefikFindings,
  subnetsFromCompose,
  templateCommentFindings,
} from './server-check.mjs';
import { diskWatchSetupFindings, diskWatchUnitFindings } from './disk-watch-check.mjs';
import { backupPolicyFindings, restorePolicyFindings } from './storage-policy-check.mjs';
import { composeEnvironment } from './stack-plan.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER_DIR = join(ROOT, 'deploy', 'server');
const SECRETS_DIR = join(SERVER_DIR, 'secrets.example');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

// Erkennbar erfundener Rechnername; der echte kommt auf dem Server aus dessen Umgebung.
const PUBLIC_HOST = 'app.flovu-check.test';
const OPERATOR_HOST = 'betrieb.flovu-check.test';

const placeholder = (name) => `registry.fluvo.test/${name}:0.0.0-check@sha256:${'a'.repeat(64)}`;

function composeEnv() {
  return composeEnvironment(withoutDockerOverrides(process.env), {
    FLOVU_APP_IMAGE: placeholder('fluvo-app'),
    FLOVU_BACKUP_IMAGE: placeholder('fluvo-backup'),
    FLOVU_OPS_IMAGE: placeholder('fluvo-ops'),
    FLOVU_SECRETS_DIR: SECRETS_DIR,
    FLOVU_ACME_DIR: '/opt/fluvo-check/acme',
    FLOVU_PUBLIC_HOST: PUBLIC_HOST,
    FLOVU_OPERATOR_HOST: OPERATOR_HOST,
  });
}

async function resolvedCompose() {
  const result = await docker(
    [
      'compose',
      '-f',
      join(SERVER_DIR, 'compose.yml'),
      '--profile',
      'ops',
      'config',
      '--format',
      'json',
    ],
    { env: composeEnv() },
  );
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n').slice(-3).join('\n');
    throw new Error(`docker compose config fehlgeschlagen:\n${detail}`);
  }
  return JSON.parse(result.stdout);
}

function pins() {
  const findings = [];
  const postgis = postgisImageFromDockerfile(read('Dockerfile'));
  if (postgis === undefined)
    findings.push('Dockerfile: POSTGIS_IMAGE nicht mit Tag und Digest gepinnt');
  else if (!read('docker-compose.yml').includes(`image: ${postgis}`)) {
    findings.push('docker-compose.yml: anderes PostGIS-Image als im Dockerfile');
  }
  return { pins: { postgis, traefik: TRAEFIK_IMAGE }, findings };
}

function secretExamples() {
  return Object.fromEntries(
    readdirSync(SECRETS_DIR)
      .filter((file) => file.endsWith('.env'))
      .map((file) => [file, readFileSync(join(SECRETS_DIR, file), 'utf8')]),
  );
}

// Die Dateien des Ordners, den Compose dem Türsteher als /etc/traefik/dynamic einbindet — geprüft wird, was
// er wirklich lädt, nicht ein angenommener Ort.
function boundDynamicFiles(config) {
  const mount = (config?.services?.proxy?.volumes ?? []).find(
    (volume) => volume?.target === '/etc/traefik/dynamic',
  );
  if (typeof mount?.source !== 'string') return {};
  return Object.fromEntries(
    readdirSync(mount.source)
      .filter((file) => /\.ya?ml$/.test(file))
      .map((file) => [file, readFileSync(join(mount.source, file), 'utf8')]),
  );
}

function report(label, findings) {
  if (findings.length === 0) console.log(`ok     ${label}`);
  else console.error(`FEHLER ${label}:\n  ${findings.join('\n  ')}`);
  return findings.length;
}

let exitCode = 1;
try {
  const config = await resolvedCompose();
  const pinned = pins();
  let count = 0;
  count += report('Image-Pins wie Dockerfile, docker-compose.yml und Türsteher', pinned.findings);
  count += report(
    'Compose: Netzplan, Härtung, Programm hinter dem Türsteher, Datenbank, Probe',
    composeFindings(config, pinned.pins),
  );
  count += report(
    'pg_hba: Rollen nur aus ihrem Netz, am Ende reject',
    pgHbaFindings(read('deploy', 'server', 'postgres', 'pg_hba.conf'), subnetsFromCompose(config)),
  );
  count += report(
    'Türsteher: geteilte Einstellungen plus Zertifikatsstelle',
    serverTraefikFindings(
      read('deploy', 'server', 'proxy', 'traefik.yml'),
      read('deploy', 'proxy', 'traefik.yml'),
    ),
  );
  count += report(
    'Türsteher: jeder Weg an FLOVU_PUBLIC_HOST oder FLOVU_OPERATOR_HOST gebunden, Zertifikatsstelle, TLS ab 1.2, strenge SNI',
    domainBindingFindings(boundDynamicFiles(config)),
  );
  count += report(
    'Türsteher: Betreiber-Bereich nur unter eigenem Namen, Erlaubnisliste vor eigenem Bremstopf, sonst /api/operator am Türsteher',
    operatorRouteFindings(boundDynamicFiles(config)),
  );
  count += report(
    'Compose: Erlaubnisliste des Betreiber-Namens nur am Türsteher, Vorgabe nur für eine fehlende Zeile',
    operatorAllowComposeFindings(read('deploy', 'server', 'compose.yml')),
  );
  count += report(
    'Türsteher: Wege des Servers wie die geteilten, bis auf die Bindung an die Domain',
    serverDynamicFindings(
      read('deploy', 'server', 'proxy', 'dynamic', 'fluvo.yml'),
      read('deploy', 'proxy', 'dynamic', 'fluvo.yml'),
    ),
  );
  count += report(
    'Türsteher: kein Template-Befehl in einem Kommentar der Wege',
    templateCommentFindings({
      ...boundDynamicFiles(config),
      'deploy/proxy/dynamic/fluvo.yml': read('deploy', 'proxy', 'dynamic', 'fluvo.yml'),
    }),
  );
  count += report('deploy/: kein fest eingetragener Rechnername', hostNameFindings(deployFiles(ROOT)));
  count += report(
    'Host: daemon.json',
    daemonJsonFindings(read('deploy', 'server', 'host', 'daemon.json')),
  );
  count += report(
    'Host: Aufbewahrung der Protokolle',
    journaldFindings(read('deploy', 'server', 'host', 'journald-fluvo.conf')),
  );
  count += report(
    'Host: Plattenwarnung (Units und Einrichtung)',
    [
      ...diskWatchUnitFindings({
        service: read('deploy', 'server', 'host', 'flovu-disk-watch.service'),
        timer: read('deploy', 'server', 'host', 'flovu-disk-watch.timer'),
      }),
      ...diskWatchSetupFindings(read('deploy', 'server', 'host', 'setup-host.sh')),
    ],
  );
  count += report(
    'Zweiter Ort: Zugang des Servers legt nur an, Lese-Zugang liest nur',
    [
      ...backupPolicyFindings(read('deploy', 'server', 'backup', 'ovh-backup-user-policy.json')),
      ...restorePolicyFindings(
        read('deploy', 'server', 'backup', 'ovh-backup-restore-user-policy.json'),
      ),
    ],
  );
  count += report('Beispiel-Geheimnisdateien: nur Namen', secretsExampleFindings(secretExamples()));
  count += report('deploy/: keine alten Einstellungsnamen', legacyNameFindings(deployFiles(ROOT)));
  if (count === 0) {
    console.log('\ncheck:server bestanden.');
    exitCode = 0;
  } else {
    console.error(`\ncheck:server: ${count} Befund(e).`);
  }
} catch (error) {
  console.error(
    `\ncheck:server abgebrochen: ${error instanceof Error ? error.message : 'unbekannt'}`,
  );
}
process.exit(exitCode);
