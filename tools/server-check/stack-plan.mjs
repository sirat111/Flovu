// Reine Bausteine von stack.mjs (`pnpm check:server-stack`, `pnpm server:serve`): Wegwerf-Geheimnisse,
// Override-Datei ohne benannte Volumes, Auswertung dessen, was die laufende Aufstellung zurückmeldet. Kein
// Dateisystem; Docker nur über den hereingereichten Aufruf (throwawayCertificate). Befunde nennen Rollen,
// Netze, Dienste und Variablennamen — nie Werte oder Adressen der Gegenstelle.

// 24 Byte = 192 Bit Zufall je Passwort; hex, damit es in jeder Umgebungsdatei ohne Anführungszeichen steht.
const SECRET_BYTES = 24;
const SECRET_NAMES = [
  'postgresPassword',
  'appPassword',
  'migratorPassword',
  'backupPassword',
  'operatorPassword',
  'probePostgresPassword',
  'probeAppPassword',
  'probeMigratorPassword',
];

/** Je Zugang ein frisches Passwort; `randomBytes` wird hereingereicht (testbar). */
export function throwawaySecrets(randomBytes) {
  return Object.fromEntries(
    SECRET_NAMES.map((name) => [name, randomBytes(SECRET_BYTES).toString('hex')]),
  );
}

// Schlüssel des zweiten Faktors der Betreiber-Konten (ADR 0071 Punkt 4): genau 32 Byte, base64url ohne Auffüllung.
const TOTP_KEY_BYTES = 32;
const TOTP_KEY = /^[A-Za-z0-9_-]{43}$/;

/** Ein frischer Schlüssel des zweiten Faktors; `randomBytes` wird hereingereicht (testbar). */
export function throwawayTotpKey(randomBytes) {
  return randomBytes(TOTP_KEY_BYTES).toString('base64url');
}

const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;

/** Nur der öffentliche Schlüssel aus der Ausgabe von age-keygen; der private bleibt außen vor. */
export function ageRecipientFrom(output) {
  return /(?:^|\s)(age1[02-9ac-hj-np-z]{58})(?:\s|$)/m.exec(output)?.[1];
}

const envText = (entries) =>
  `${Object.entries(entries)
    .map(([name, value]) => `${name}=${value}`)
    .join('\n')}\n`;

/**
 * Inhalt der Geheimnisdateien wie deploy/server/secrets.example, mit Werten. Zusammengehörige Felder
 * bekommen denselben Wert; die Probe eigene. Gesichert wird nur lokal, ohne Wächter und Lebenszeichen. Den
 * Schlüssel des zweiten Faktors bekommt nur das Programm.
 */
export function secretFiles(secrets, ageRecipient, totpKey) {
  if (!AGE_RECIPIENT.test(ageRecipient)) throw new Error('kein öffentlicher age-Schlüssel');
  if (!TOTP_KEY.test(totpKey)) throw new Error('kein Schlüssel aus 32 Byte (base64url)');
  return {
    'app.env': envText({
      FLOVU_APP_PASSWORD: secrets.appPassword,
      FLOVU_OPERATOR_PASSWORD: secrets.operatorPassword,
      FLOVU_OPERATOR_TOTP_KEY: totpKey,
      FLOVU_ERROR_REPORT_MODE: '',
      FLOVU_ERROR_REPORT_URL: '',
      FLOVU_ERROR_REPORT_CONTENT: '',
      FLOVU_ERROR_REPORT_RESET_URL: '',
    }),
    'db.env': envText({
      POSTGRES_PASSWORD: secrets.postgresPassword,
      FLOVU_APP_PASSWORD: secrets.appPassword,
      FLOVU_MIGRATOR_PASSWORD: secrets.migratorPassword,
      FLOVU_BACKUP_PASSWORD: secrets.backupPassword,
      FLOVU_OPERATOR_PASSWORD: secrets.operatorPassword,
    }),
    'ops.env': envText({
      FLOVU_MIGRATOR_PASSWORD: secrets.migratorPassword,
      FLOVU_APP_PASSWORD: secrets.appPassword,
    }),
    'backup.env': envText({
      FLOVU_BACKUP_DB_PASSWORD: secrets.backupPassword,
      FLOVU_BACKUP_PROBE_PASSWORD: secrets.probePostgresPassword,
      FLOVU_BACKUP_AGE_RECIPIENT: ageRecipient,
      FLOVU_BACKUP_STORAGE: 'local-only',
      FLOVU_BACKUP_S3_ENDPOINT: '',
      FLOVU_BACKUP_S3_REGION: '',
      FLOVU_BACKUP_S3_BUCKET: '',
      FLOVU_BACKUP_S3_PREFIX: '',
      FLOVU_BACKUP_S3_ACCESS_KEY_ID: '',
      FLOVU_BACKUP_S3_SECRET_ACCESS_KEY: '',
      FLOVU_BACKUP_HEARTBEAT_URL: '',
      FLOVU_BACKUP_HEARTBEAT_FAIL_URL: '',
      FLOVU_BACKUP_REGISTER_HEARTBEAT_URL: '',
      FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL: '',
      FLOVU_BACKUP_REGISTER_ALARM_MINUTES: '',
    }),
    'backup-probe.env': envText({
      POSTGRES_PASSWORD: secrets.probePostgresPassword,
      FLOVU_APP_PASSWORD: secrets.probeAppPassword,
      FLOVU_MIGRATOR_PASSWORD: secrets.probeMigratorPassword,
    }),
    // Liest nur die Plattenwarnung auf dem Host, kein Container; liegt aber im selben Ordner.
    'disk-watch.env': envText({
      FLOVU_DISK_WATCH_URL: '',
      FLOVU_DISK_WATCH_FAIL_URL: '',
      FLOVU_DISK_WATCH_MAX_PERCENT: '',
    }),
  };
}

/** Umgebung für Compose: eigene FLOVU_* (auch unter den alten Namen FLUVO_*, ADR 0063), PG*, COMPOSE_* und DOCKER_* bleiben außen vor. */
export function composeEnvironment(env, values) {
  const own = Object.entries(env).filter(
    ([name]) => !/^(?:FLOVU_|FLUVO_|PG|COMPOSE_|DOCKER_)/i.test(name),
  );
  return { ...Object.fromEntries(own), ...values };
}

// Ein neues tmpfs gehört root; uid/gid/mode geben es dem Nutzer des Dienstes, wie sonst das Volume aus
// dem Image Besitz und Rechte übernähme.
const TMPFS_SIZE = '1g';

/**
 * Override für die Wegwerf-Aufstellung: jedes benannte Volume wird zu einem tmpfs (oder, für einen
 * Neustart des Docker-Dienstes, zu einem Ordner), damit am Ende nichts außer Containern und Netzen
 * abzuräumen ist.
 */
export function ephemeralOverride(config, { persist = {} }) {
  const services = {};
  const resetVolumes = new Set();
  for (const [name, service] of Object.entries(config.services ?? {})) {
    const volumes = service.volumes ?? [];
    const named = volumes.filter((volume) => volume.type === 'volume');
    if (named.length === 0) continue;
    const [uid, gid] = String(service.user ?? '').split(':');
    if (!/^\d+$/.test(uid ?? '') || !/^\d+$/.test(gid ?? '')) {
      throw new Error(`Dienst ${name}: kein fester Nutzer für das Ersatz-Volume`);
    }
    const kept = volumes.filter((volume) => volume.type !== 'volume');
    const tmpfs = [...(service.tmpfs ?? [])];
    for (const volume of named) {
      resetVolumes.add(volume.source);
      const dir = persist[volume.source];
      if (dir === undefined) {
        tmpfs.push(`${volume.target}:size=${TMPFS_SIZE},uid=${uid},gid=${gid},mode=0700`);
      } else {
        kept.push({
          type: 'bind',
          source: dir,
          target: volume.target,
          bind: { create_host_path: false },
        });
      }
    }
    services[name] = { volumes: kept, tmpfs };
  }
  return { services, resetVolumes: [...resetVolumes] };
}

const DYNAMIC_TARGET = '/etc/traefik/dynamic';

/**
 * Das Override um den Türsteher ergänzen: Seine Wege kommen aus `dir`, einer Kopie der Wege des Servers mit
 * einem Wegwerf-Zertifikat daneben. Mit strenger SNI braucht er ein Zertifikat für den Rechnernamen, und
 * liegt eines vor, fragt er die Zertifikatsstelle nicht — die Prüfung bleibt ohne Verkehr nach draußen.
 */
export function withProxyDynamicDir(override, config, dir) {
  const proxy = config.services?.proxy;
  const volumes = proxy?.volumes ?? [];
  if (!volumes.some((volume) => volume.target === DYNAMIC_TARGET)) {
    throw new Error(`Dienst proxy: kein Ordner nach ${DYNAMIC_TARGET} eingebunden`);
  }
  const replaced = volumes.map((volume) =>
    volume.target === DYNAMIC_TARGET ? { ...volume, source: dir } : volume,
  );
  return {
    ...override,
    services: { ...override.services, proxy: { volumes: replaced, tmpfs: proxy.tmpfs ?? [] } },
  };
}

/** Dynamische Datei für das Wegwerf-Zertifikat, dessen Dateien neben ihr im eingebundenen Ordner liegen. */
export function throwawayCertificateYaml() {
  return [
    'tls:',
    '  certificates:',
    `    - certFile: ${DYNAMIC_TARGET}/throwaway-cert.pem`,
    `      keyFile: ${DYNAMIC_TARGET}/throwaway-key.pem`,
    '',
  ].join('\n');
}

// `-{5}` statt fünf Striche: So trifft keine Schlüssel-Suche den Text dieser Datei.
const PEM_BLOCK = /-{5}BEGIN ([A-Z ]+)-{5}\r?\n[\s\S]*?-{5}END \1-{5}\r?\n?/g;

/** Zertifikat und Schlüssel aus der Ausgabe von `openssl req -x509` (beide nach stdout). */
export function pemParts(output) {
  const blocks = [...String(output).matchAll(PEM_BLOCK)];
  const cert = blocks.find((block) => block[1] === 'CERTIFICATE')?.[0];
  const key = blocks.find((block) => block[1].endsWith('PRIVATE KEY'))?.[0];
  return cert === undefined || key === undefined ? undefined : { cert, key };
}

/**
 * Selbst ausgestelltes Zertifikat nur für `host` (ein Name oder eine Liste, etwa Restaurant- und
 * Betreiber-Name), einen Tag gültig, aus openssl in `image` (ein Image mit
 * openssl, z. B. das Datenbank-Image) ohne Netz. Beide Teile gehen über stdout, damit die Dateien dem Aufrufer
 * gehören und mit seinem Temp-Ordner verschwinden. `run(dockerArgs)` führt die Docker-Kommandozeile aus und
 * liefert { stdout }; ein Fehlschlag wirft dort. Liefert { cert, key } als PEM-Text.
 */
export async function throwawayCertificate(run, image, host) {
  const hosts = Array.isArray(host) ? host : [host];
  if (hosts.length === 0 || hosts.some((name) => !/^[a-z0-9.-]+$/.test(name))) {
    throw new Error('Wegwerf-Zertifikat: ungültiger Rechnername');
  }
  const result = await run([
    'run',
    '--rm',
    '--network',
    'none',
    '--entrypoint',
    'openssl',
    image,
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-days',
    '1',
    '-subj',
    `/CN=${hosts[0]}`,
    '-addext',
    `subjectAltName=${hosts.map((name) => `DNS:${name}`).join(',')}`,
    '-keyout',
    '/dev/stdout',
    '-out',
    '/dev/stdout',
  ]);
  const parts = pemParts(result.stdout);
  if (parts === undefined) throw new Error('openssl lieferte kein Wegwerf-Zertifikat');
  return parts;
}

// JSON ist gültiges YAML; die Markierungen `!override` und `!reset` ersetzen Listen bzw. entfernen
// Einträge, statt sie mit der Compose-Datei zu mischen.
const list = (items) =>
  items.length === 0
    ? ' []\n'
    : `\n${items.map((item) => `      - ${JSON.stringify(item)}\n`).join('')}`;

/** Das Override aus `ephemeralOverride` als Compose-Datei. */
export function overrideYaml(override) {
  const services = Object.entries(override.services)
    .map(
      ([name, { volumes, tmpfs }]) =>
        `  ${name}:\n    volumes: !override${list(volumes)}    tmpfs: !override${list(tmpfs)}`,
    )
    .join('');
  const volumes = override.resetVolumes.map((name) => `  ${name}: !reset null\n`).join('');
  return `services:\n${services}${volumes === '' ? '' : `volumes:\n${volumes}`}`;
}

// ---------------------------------------------------------------------------------------------------
// Auswertung

// /proc/net/tcp schreibt jede 32-Bit-Gruppe in Byte-Reihenfolge des Rechners (x86/arm64: little-endian).
function wordBytes(hex) {
  const bytes = [];
  for (let at = 0; at < hex.length; at += 8) {
    const word = hex.slice(at, at + 8);
    for (let i = 6; i >= 0; i -= 2) bytes.push(Number.parseInt(word.slice(i, i + 2), 16));
  }
  return bytes;
}

function ipv6Text(bytes) {
  const mapped = bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 255 && bytes[11] === 255;
  if (mapped) return bytes.slice(12).join('.');
  const groups = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  // Längste Folge von Nullgruppen (mindestens zwei) wird zu `::`.
  let best = { at: -1, length: 0 };
  for (let i = 0; i < 8; i += 1) {
    let length = 0;
    while (i + length < 8 && groups[i + length] === '0') length += 1;
    if (length > best.length) best = { at: i, length };
  }
  if (best.length < 2) return groups.join(':');
  return `${groups.slice(0, best.at).join(':')}::${groups.slice(best.at + best.length).join(':')}`;
}

function addressText(hex) {
  const bytes = wordBytes(hex);
  return bytes.length === 4 ? bytes.join('.') : ipv6Text(bytes);
}

/** Gegenstellen der bestehenden Verbindungen auf `port`, aus /proc/net/tcp und /proc/net/tcp6. */
export function remoteAddresses(procText, port) {
  const remotes = [];
  for (const line of procText.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    const [, local, remote, state] = fields;
    if (local === undefined || remote === undefined || state !== '01') continue;
    const [, localPort] = local.split(':');
    if (Number.parseInt(localPort ?? '', 16) !== port) continue;
    remotes.push(addressText(remote.split(':')[0] ?? ''));
  }
  return remotes;
}

/** Liegt eine IPv4-Adresse im Subnetz (a.b.c.d/n)? IPv6 nie. */
export function inSubnet(address, cidr) {
  const toNumber = (ip) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(address)) return false;
  const [base, bits] = cidr.split('/');
  const size = 2 ** (32 - Number(bits));
  return Math.floor(toNumber(address) / size) === Math.floor(toNumber(base) / size);
}

// Rollen je Netz: aus `database` nur das Programm (samt Betreiber-Bereich, ADR 0071), aus `backup` nur die
// Sicherung, aus `migrate` Umbau und Betreiber-Skripte (die auch als Laufzeitrolle lesen).
const ROLES_OF_NETWORK = {
  database: ['fluvo_app', 'fluvo_operator'],
  backup: ['fluvo_backup'],
  migrate: ['fluvo_migrator', 'fluvo_app'],
};

/** Zeilen aus pg_stat_activity ({ user, address }) mit Netzwerk-Adresse. */
export function connectionFindings(rows, subnets) {
  const findings = [];
  for (const { user, address } of rows) {
    const network = Object.keys(ROLES_OF_NETWORK).find((net) => inSubnet(address, subnets[net]));
    if (network === undefined) findings.push(`Verbindung als ${user} aus keinem erlaubten Netz`);
    else if (!ROLES_OF_NETWORK[network].includes(user)) {
      findings.push(`Verbindung als ${user} aus dem Netz ${network}`);
    }
  }
  const app = rows.some(
    (row) => row.user === 'fluvo_app' && inSubnet(row.address, subnets.database),
  );
  if (!app) findings.push('keine Verbindung als fluvo_app aus dem Netz database');
  return findings;
}

/** `docker compose ps --format json`: Ports nur am Türsteher, genau 8080 und 8443. */
export function publishedPortFindings(entries) {
  const findings = [];
  for (const entry of entries) {
    const published = (entry.Publishers ?? []).filter((p) => Number(p.PublishedPort) > 0);
    if (entry.Service === 'proxy') {
      const targets = [...new Set(published.map((p) => Number(p.TargetPort)))].sort(
        (a, b) => a - b,
      );
      if (targets.join(',') !== '8080,8443')
        findings.push('proxy: nicht genau 8080 und 8443 veröffentlicht');
    } else if (published.length > 0) {
      findings.push(`${entry.Service}: veröffentlichte Ports`);
    }
  }
  if (!entries.some((entry) => entry.Service === 'proxy')) findings.push('proxy läuft nicht');
  return findings;
}

/** Welche der Werte im Text stehen — nur ihre Namen. */
export function leakFindings(label, text, values) {
  return Object.entries(values)
    .filter(([, value]) => value !== '' && text.includes(value))
    .map(([name]) => `${label} enthält ${name}`);
}

// Ausgang von `compose run --rm -T ops` mit dem Umbau-Läufer. `deploy/server/deploy.sh` zählt den Umbau nur mit der
// Zeile „Umbau fertig: N …“ auf stdout; `ops` schreibt kein Protokoll, die Zeile muss also beim Aufrufer ankommen.
export function migrateOutputFindings({ code, stdout }) {
  if (code !== 0) return [`Umbau endete mit ${code}`];
  return /^Umbau fertig: \d+ /m.test(stdout)
    ? []
    : ['Ausgabe des Umbaus kam nicht auf stdout an (keine Zeile „Umbau fertig: N …“)'];
}

const BACKUP_FAILURES = new Set([
  'config_invalid',
  'self_check_failed',
  'source_unreachable',
  'pipeline_failed',
  'probe_findings',
  'run_failed',
  'run_crashed',
  'lock_timeout',
  'ownership_differs',
  'storage_check_failed',
  'upload_failed',
  'usage',
]);

/** Protokoll des Sicherungs-Containers: ein Lauf gelungen, keiner gescheitert. */
export function backupLogFindings(text) {
  const events = text.split(/\r?\n/).flatMap((line) => {
    const json = line.slice(line.indexOf('{'));
    try {
      const event = JSON.parse(json)?.event;
      return typeof event === 'string' ? [event] : [];
    } catch {
      // Keine JSON-Zeile (z. B. Präfix von Compose ohne Inhalt): zählt nicht.
      return [];
    }
  });
  const failures = [...new Set(events.filter((event) => BACKUP_FAILURES.has(event)))];
  if (failures.length > 0) return failures.map((event) => `Sicherung: ${event}`);
  return events.includes('run_succeeded') ? [] : ['Sicherung: noch kein run_succeeded'];
}
