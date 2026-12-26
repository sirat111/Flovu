// Reine Bausteine von `pnpm check:server`: die Server-Aufstellung aus deploy/server prüfen (ADR 0059, 0061,
// 0062). Kein Docker, kein Netz — das macht cli.mjs. Jede Funktion gibt eine Liste von Befunden zurück; leer
// heißt bestanden. Befunde nennen Dienste, Netze, Schlüssel und Variablennamen, nie den Wert einer Variablen:
// in der Compose-Ausgabe stehen auf dem Server die Geheimnisse.
import { readFileSync, readdirSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';
import { join } from 'node:path';
import { findLegacyEnvNames, newNameOf } from '../legacy-env/legacy-env.mjs';
import { dockerfileImage } from '../pin-check/pin-check.mjs';
import { staticConfigFindings } from '../proxy-check/proxy-check.mjs';
import { inSubnet } from './stack-plan.mjs';

// Feste Subnetze, damit pg_hba je Netz entscheiden kann. IPv6 nur außen (Absender-Adressen); die inneren
// Netze bleiben IPv4. Intern heißt ohne Ausgang: Datenbank, Sicherung, Probe und Umbau erreichen nichts
// draußen.
export const SERVER_NETWORKS = {
  public: { subnet: '10.157.0.0/24', ipv6: true, internal: false, members: ['proxy'] },
  edge: { subnet: '10.157.1.0/24', ipv6: false, internal: false, members: ['proxy', 'app'] },
  database: {
    subnet: '10.157.2.0/24',
    ipv6: false,
    internal: true,
    members: ['app', 'db'],
  },
  backup: { subnet: '10.157.3.0/24', ipv6: false, internal: true, members: ['db', 'backup'] },
  probe: {
    subnet: '10.157.4.0/24',
    ipv6: false,
    internal: true,
    members: ['backup', 'backup-probe'],
  },
  'backup-egress': {
    subnet: '10.157.5.0/24',
    ipv6: false,
    internal: false,
    members: ['backup'],
  },
  // Umbau und Betreiber-Skripte: der Migrator meldet sich nur von hier an, nie aus dem Netz des Programms.
  migrate: { subnet: '10.157.6.0/24', ipv6: false, internal: true, members: ['db', 'ops'] },
};

// Feste Adresse des Türstehers im Netz edge: das Programm glaubt nur ihm die Absender-Angabe (ADR 0061).
export const PROXY_EDGE_ADDRESS = '10.157.1.2';

const SERVICES = ['proxy', 'app', 'db', 'backup', 'backup-open', 'backup-probe', 'ops'];
// Öffnet im Ernstfall eine Sicherung und das Löschregister (ADR 0064): Seine Ausgabe ist deren Klartext.
const OPEN_SERVICE = 'backup-open';
// Laufen nur einzeln per `run --rm`, ohne Protokoll des Docker-Dienstes, und nie mit `up`.
const RUN_ONLY_SERVICES = new Set(['ops', OPEN_SERVICE]);
const DATA_DIR = '/var/lib/postgresql/data';
const HBA_SOURCE = 'deploy/server/postgres/pg_hba.conf';
// Rollen der Anwendung, Sicherungsrolle (ADR 0062) und Betreiber-Rolle (ADR 0069 A): Fehlt eine, scheitert die
// Ersteinrichtung oder — bei der Betreiber-Rolle — die Migration, die ihr Rechte und Policies vergibt.
const ROLE_SCRIPTS = ['20-fluvo-roles.sh', '30-fluvo-backup-role.sh', '40-fluvo-operator-role.sh'];
// Die Probe braucht keine Sicherungsrolle (der Abzug vergibt ihr nichts), wohl aber die Betreiber-Rolle: Der Abzug
// trägt Rechte und Policies für sie, ohne sie bricht das Einspielen ab.
const PROBE_ROLE_SCRIPTS = ['20-fluvo-roles.sh', '40-fluvo-operator-role.sh'];
const initScript = (script) => [
  `/docker-entrypoint-initdb.d/${script}`,
  `docker/postgres/init/${script}`,
];

// Erlaubte Bind-Mounts je Dienst: Ziel im Container → Quellen im Repo, immer nur lesend. Alles andere ist
// entweder ein benanntes Volume oder ein Befund. Für die Wege des Türstehers ist auch der geteilte Ordner
// eine Konfiguration aus dem Repo; ob der eingebundene Ordner an die Domain bindet, prüft
// domainBindingFindings über genau diesen Ordner.
const CONFIG_MOUNTS = {
  proxy: {
    '/etc/traefik/traefik.yml': ['deploy/server/proxy/traefik.yml'],
    '/etc/traefik/dynamic': ['deploy/server/proxy/dynamic', 'deploy/proxy/dynamic'],
  },
  db: Object.fromEntries(
    [['/etc/postgresql/pg_hba.conf', HBA_SOURCE], ...ROLE_SCRIPTS.map(initScript)].map(
      ([target, source]) => [target, [source]],
    ),
  ),
  'backup-probe': Object.fromEntries(
    PROBE_ROLE_SCRIPTS.map(initScript).map(([target, source]) => [target, [source]]),
  ),
};
// Nur diese Dienste halten Daten über einen Neustart: Zertifikate, Datenbank, Sicherungsordner. Der Dienst zum Öffnen
// liest den Sicherungsordner nur (openFindings).
const NAMED_VOLUME_SERVICES = new Set(['proxy', 'db', 'backup', OPEN_SERVICE]);
const BACKUP_VOLUME = 'backup-spool';
// Die Zertifikatsablage darf ein beschreibbarer Ordner des Servers sein: ein neues benanntes Volume gehörte
// root, und der Türsteher läuft ohne Root.
const ACME_DIR = '/acme';

// Zugänge, die nicht in die Umgebung eines Dienstes gehören. Das Programm meldet sich als fluvo_app an und, für
// den Betreiber-Bereich, als fluvo_operator — sonst mit keiner Rolle; PGUSER und PGPASSWORD ließen node-pg still
// auf eine andere Rolle ausweichen.
// Zugang der Betreiber-Rolle fluvo_operator (ADR 0069 A) und Schlüssel des zweiten Faktors der Betreiber-Konten:
// Beides hat nur das Programm, das den Betreiber-Bereich ausliefert und dessen Konto-Befehl im laufenden Container
// läuft (ADR 0071 Punkt 7). Wartung und Sicherung bekommen weder das eine noch das andere.
const OPERATOR_ROLE_ACCESS = /^FLOVU_OPERATOR_(?:USER|PASSWORD)$/;
const OPERATOR_TOTP_KEY = /^FLOVU_OPERATOR_TOTP_KEY$/;
const FOREIGN_TO_APP = [
  /^POSTGRES_/,
  /^FLOVU_MIGRATOR_/,
  /^FLOVU_BACKUP_/,
  /^FLOVU_OPERATOR_KEY$/,
  /^PGUSER$/,
  /^PGPASSWORD$/,
];
const FOREIGN_ENV = {
  app: FOREIGN_TO_APP,
  backup: [
    /^POSTGRES_/,
    /^FLOVU_APP_/,
    /^FLOVU_MIGRATOR_/,
    /^FLOVU_OPERATOR_KEY$/,
    OPERATOR_ROLE_ACCESS,
    OPERATOR_TOTP_KEY,
    /^PGPASSWORD$/,
  ],
  ops: [OPERATOR_ROLE_ACCESS, OPERATOR_TOTP_KEY],
  // Name der Rolle und der Schalter FLOVU_OPERATOR_LOGIN braucht Skript 40 dort; ein Passwort nie (ohne Anmeldung).
  'backup-probe': [/^FLOVU_OPERATOR_PASSWORD$/, OPERATOR_TOTP_KEY],
  proxy: [/PASSWORD/, /SECRET/, /_KEY$/, /TOKEN/, /^POSTGRES_/, /^PG/],
  // Öffnen braucht nur den Ordner; der Schlüssel kommt über stdin, jeder andere Name wäre ein Zugang zu viel.
  [OPEN_SERVICE]: [/^(?!FLOVU_BACKUP_DIR$)/],
  // Ohne Anmeldung legt Skript 40 die Betreiber-Rolle nur in der Probe an (ADR 0069 A); in der Datenbank muss sie
  // sich anmelden können. Das Passwort braucht Skript 40, den Schlüssel des zweiten Faktors nie.
  db: [/^FLOVU_OPERATOR_LOGIN$/, OPERATOR_TOTP_KEY],
};

// Umgebungsdatei unter secrets/ → Dienst, der sie liest (compose.yml, env_file).
const SECRET_FILE_SERVICE = {
  'app.env': 'app',
  'db.env': 'db',
  'ops.env': 'ops',
  'backup.env': 'backup',
  'backup-probe.env': 'backup-probe',
};

const DIGEST_PINNED = /^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/;
// Volle Fassung und Digest. Welche Fassung gilt, sagt compose.yml selbst (tools/pin-check).
const PINNED_TRAEFIK = /^traefik:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/;

/** Das PostGIS-Image, auf dem die Stufe `backup` des Dockerfiles aufbaut — nur mit Tag und Digest. */
export function postgisImageFromDockerfile(text) {
  const image = dockerfileImage(text, 'backup');
  return image?.startsWith('postgis/postgis:') ? image : undefined;
}

const isIpv6 = (subnet) => typeof subnet === 'string' && subnet.includes(':');
const subnetsOf = (network) =>
  (network?.ipam?.config ?? []).map((entry) => entry?.subnet).filter((s) => typeof s === 'string');

/** IPv4-Subnetz je Netz, wie `docker compose config` es ausgibt. */
export function subnetsFromCompose(config) {
  return Object.fromEntries(
    Object.entries(config?.networks ?? {}).map(([name, network]) => [
      name,
      subnetsOf(network).find((subnet) => !isIpv6(subnet)),
    ]),
  );
}

// ---------------------------------------------------------------------------------------------------
// Compose

const normalizedPath = (path) => (typeof path === 'string' ? path.replaceAll('\\', '/') : '');
const fromRepo = (source, repoPath) => normalizedPath(source).endsWith(`/${repoPath}`);
const listOf = (value) => (Array.isArray(value) ? value : []);
const tmpfsPaths = (service) =>
  (typeof service.tmpfs === 'string' ? [service.tmpfs] : listOf(service.tmpfs)).map(
    (entry) => String(entry).split(':')[0],
  );

function imageFindings(name, image, pins) {
  if (name === 'proxy') {
    return PINNED_TRAEFIK.test(image ?? '')
      ? []
      : ['proxy: image nicht Traefik mit voller Fassung und Digest'];
  }
  if (name === 'db' || name === 'backup-probe') {
    return image === pins.postgis && pins.postgis !== undefined
      ? []
      : [`${name}: image nicht das festgeschriebene PostGIS-Image`];
  }
  return typeof image === 'string' && DIGEST_PINNED.test(image)
    ? []
    : [`${name}: image ohne Digest (@sha256)`];
}

function userFindings(name, user) {
  if (typeof user !== 'string' || user === '') return [`${name}: user nicht gesetzt`];
  const [uid, gid] = user.split(':');
  const root = (part) => part === 'root' || part === '0';
  return root(uid) || root(gid) ? [`${name}: user ist root`] : [];
}

function hardeningFindings(name, service) {
  const findings = [...userFindings(name, service.user)];
  if (!listOf(service.cap_drop).includes('ALL')) findings.push(`${name}: cap_drop ohne ALL`);
  if (listOf(service.cap_add).length > 0) findings.push(`${name}: cap_add gesetzt`);
  const securityOpt = listOf(service.security_opt);
  if (!securityOpt.some((opt) => /^no-new-privileges(?:[:=]true)?$/.test(opt))) {
    findings.push(`${name}: no-new-privileges fehlt in security_opt`);
  }
  if (securityOpt.some((opt) => /unconfined/.test(opt))) {
    findings.push(`${name}: security_opt mit unconfined`);
  }
  if (service.read_only !== true) findings.push(`${name}: read_only nicht gesetzt`);
  if (service.mem_limit === undefined || service.mem_limit === '' || service.mem_limit === null) {
    findings.push(`${name}: mem_limit fehlt`);
  }
  if (service.privileged === true) findings.push(`${name}: privileged`);
  for (const key of ['network_mode', 'pid', 'ipc', 'userns_mode', 'devices', 'volumes_from']) {
    // Der Dienst zum Öffnen hat ausdrücklich kein Netz; das verlangt openFindings.
    if (name === OPEN_SERVICE && key === 'network_mode') continue;
    if (service[key] !== undefined && service[key] !== null)
      findings.push(`${name}: ${key} gesetzt`);
  }
  findings.push(...loggingFindings(name, service.logging));
  return findings;
}

// Zwei Dienste schalten ihr Protokoll ab, denn ihre Ausgabe darf nie ins journald (ADR 0057, ADR 0064): der
// Betreiber-Container (Einladungs-Links, Drucker-Schlüssel) und der Dienst zum Öffnen (Klartext einer Sicherung).
// Alle anderen behalten die Einstellung des Docker-Dienstes.
function loggingFindings(name, logging) {
  if (RUN_ONLY_SERVICES.has(name)) {
    const keys = logging !== null && typeof logging === 'object' ? Object.keys(logging) : [];
    const off = logging?.driver === 'none' && keys.length === 1;
    return off ? [] : [`${name}: logging muss genau driver: none sein (Ausgabe nie ins Protokoll)`];
  }
  return logging === undefined
    ? []
    : [`${name}: eigener logging-Eintrag (es gilt der Docker-Dienst)`];
}

function volumeFindings(name, service) {
  const findings = [];
  const allowed = CONFIG_MOUNTS[name] ?? {};
  for (const volume of listOf(service.volumes)) {
    const source = normalizedPath(volume?.source);
    const target = String(volume?.target ?? '');
    if (/docker\.sock/.test(source) || /docker\.sock/.test(target)) {
      findings.push(`${name}: Docker-Socket (docker.sock) eingebunden`);
    } else if (volume?.type === 'bind') {
      const repoPaths = allowed[target] ?? [];
      if (name === 'proxy' && target === ACME_DIR) continue;
      if (volume.read_only !== true) {
        findings.push(`${name}: Bind-Mount nach ${target} nicht nur lesend`);
      } else if (!repoPaths.some((repoPath) => fromRepo(source, repoPath))) {
        findings.push(
          `${name}: Bind-Mount nach ${target} ist keine Konfigurationsdatei aus dem Repo`,
        );
      }
    } else if (volume?.type === 'volume') {
      if (name === 'backup-probe') {
        findings.push(`${name}: Volume an ${target} — Daten nur im Arbeitsspeicher (tmpfs)`);
      } else if (!NAMED_VOLUME_SERVICES.has(name) || typeof volume.source !== 'string') {
        findings.push(`${name}: Volume an ${target} nicht vorgesehen`);
      }
    } else if (volume?.type !== 'tmpfs') {
      findings.push(`${name}: Mount-Art ${volume?.type} an ${target} nicht vorgesehen`);
    }
  }
  return findings;
}

function restartFindings(name, restart) {
  if (RUN_ONLY_SERVICES.has(name)) {
    return restart === undefined || restart === 'no'
      ? []
      : [`${name}: restart gesetzt (läuft nur per run --rm)`];
  }
  return restart === 'unless-stopped' ? [] : [`${name}: restart nicht unless-stopped`];
}

function portFindings(name, ports) {
  const list = listOf(ports);
  if (name !== 'proxy') return list.length > 0 ? [`${name}: veröffentlichte Ports`] : [];
  const targets = list.map((port) => Number(port?.target)).sort((a, b) => a - b);
  const published = list.every((port) => port?.published !== undefined && port.published !== '');
  if (targets.join(',') !== '8080,8443' || !published) {
    return ['proxy: Ports nicht genau 8080 und 8443 veröffentlicht'];
  }
  return [];
}

function networkMembershipFindings(name, service) {
  const findings = [];
  const joined = Object.keys(service.networks ?? {});
  for (const net of joined) {
    if (SERVER_NETWORKS[net] === undefined)
      findings.push(`${name}: im Netz ${net} außerhalb des Netzplans`);
    else if (!SERVER_NETWORKS[net].members.includes(name)) {
      findings.push(`${name}: im fremden Netz ${net}`);
    }
  }
  for (const [net, plan] of Object.entries(SERVER_NETWORKS)) {
    if (plan.members.includes(name) && !joined.includes(net))
      findings.push(`${name}: fehlt im Netz ${net}`);
  }
  return findings;
}

function networkFindings(networks) {
  const findings = [];
  for (const name of Object.keys(networks ?? {})) {
    if (SERVER_NETWORKS[name] === undefined) findings.push(`Netz ${name} steht nicht im Netzplan`);
  }
  for (const [name, plan] of Object.entries(SERVER_NETWORKS)) {
    const network = networks?.[name];
    if (network === undefined) {
      findings.push(`Netz ${name} fehlt`);
      continue;
    }
    const subnets = subnetsOf(network);
    const v4 = subnets.filter((subnet) => !isIpv6(subnet));
    const v6 = subnets.filter(isIpv6);
    if (v4.length === 0) findings.push(`Netz ${name} ohne festes Subnetz`);
    else if (v4.length !== 1 || v4[0] !== plan.subnet) {
      findings.push(`Netz ${name}: Subnetz weicht vom Netzplan ab`);
    }
    if (plan.ipv6) {
      if (network.enable_ipv6 !== true) findings.push(`Netz ${name} ohne IPv6 (enable_ipv6)`);
      if (v6.length !== 1 || !/^f[cd][0-9a-f]{0,2}:/i.test(v6[0])) {
        findings.push(`Netz ${name} ohne lokales IPv6-Subnetz (fc00::/7)`);
      }
    } else if (network.enable_ipv6 === true || v6.length > 0) {
      findings.push(`Netz ${name}: IPv6 nicht vorgesehen`);
    }
    if (plan.internal && network.internal !== true) findings.push(`Netz ${name} nicht intern`);
    if (!plan.internal && network.internal === true) {
      findings.push(`Netz ${name} ist intern, braucht aber Ausgang`);
    }
  }
  return findings;
}

// Feste Adressen liegen außerhalb des Bereichs, aus dem Docker frei vergibt (ip_range). Nach einem Neustart
// des Docker-Dienstes oder des Rechners startet Docker alle Container gleichzeitig, ohne die Reihenfolge aus
// Compose: Bekäme ein anderer Container die feste Adresse zuerst, scheiterte der Start des Dienstes
// („Address already in use“), und Docker versuchte ihn nicht erneut.
function staticAddressFindings(services, networks) {
  const findings = [];
  for (const [name, service] of Object.entries(services)) {
    for (const [net, attachment] of Object.entries(service?.networks ?? {})) {
      const address = attachment?.ipv4_address;
      if (typeof address !== 'string') continue;
      // Ohne IPv4-Subnetz meldet networkFindings schon das Netz selbst.
      const entry = (networks?.[net]?.ipam?.config ?? []).find(
        (config) => typeof config?.subnet === 'string' && !isIpv6(config.subnet),
      );
      if (entry === undefined) continue;
      const range = entry.ip_range;
      if (typeof range !== 'string') {
        findings.push(
          `Netz ${net}: ohne ip_range, die feste Adresse von ${name} wird auch frei vergeben`,
        );
      } else if (!rangeInSubnet(range, entry.subnet)) {
        findings.push(`Netz ${net}: ip_range liegt nicht im Subnetz`);
      } else if (inSubnet(address, range)) {
        findings.push(`Netz ${net}: feste Adresse von ${name} liegt in ip_range`);
      }
    }
  }
  return findings;
}

function rangeInSubnet(range, subnet) {
  const [base, bits] = range.split('/');
  return inSubnet(base ?? '', subnet) && Number(bits) >= Number(subnet.split('/')[1]);
}

// Einziger erlaubter Eintrag in extra_hosts: der eigene Rechnername des Türstehers auf Loopback, damit der
// Deploy-Befehl das Lebenszeichen durch ihn mit echtem Namen abfragt. Jeder andere Eintrag könnte Ausgänge
// des Türstehers (Zertifikatsstelle) umlenken.
const LOOPBACK_TARGETS = new Set(['127.0.0.1', '::1']);

function extraHostEntries(value) {
  if (Array.isArray(value)) {
    return value.map((entry) => {
      const text = String(entry);
      const at = text.search(/[=:]/);
      return at === -1 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
    });
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([host, target]) =>
      (Array.isArray(target) ? target : [target]).map((t) => [host, String(t)]),
    );
  }
  return [];
}

function extraHostsFindings(name, service) {
  const entries = extraHostEntries(service.extra_hosts);
  if (name !== 'proxy') return entries.length > 0 ? [`${name}: extra_hosts gesetzt`] : [];
  const own = service.environment?.FLOVU_PUBLIC_HOST;
  return entries.some(([host, target]) => host !== own || !LOOPBACK_TARGETS.has(target))
    ? ['proxy: extra_hosts nur für FLOVU_PUBLIC_HOST auf Loopback']
    : [];
}

// Türsteher und Programm binden sich an denselben Rechnernamen aus der Server-Umgebung. Befunde nennen nur
// das Feld, nie den Namen.
function hostFieldFindings(services, field) {
  const findings = [];
  const names = [];
  for (const name of ['proxy', 'app']) {
    if (services[name] === undefined) continue;
    const value = services[name].environment?.[field];
    if (typeof value !== 'string' || value.trim() === '') {
      findings.push(`${name}: ${field} fehlt oder ist leer`);
    } else {
      names.push(value);
    }
  }
  if (names.length === 2 && names[0] !== names[1]) {
    findings.push(`proxy und app: verschiedene Werte für ${field}`);
  }
  return { findings, name: names.length === 2 && names[0] === names[1] ? names[0] : undefined };
}

// Der Betreiber-Bereich hat einen eigenen Rechnernamen (ADR 0071 Punkt 1). Wäre er derselbe wie der der
// Restaurants, endete die Trennung am Türsteher.
function hostFindings(services) {
  const pub = hostFieldFindings(services, 'FLOVU_PUBLIC_HOST');
  const operator = hostFieldFindings(services, 'FLOVU_OPERATOR_HOST');
  const findings = [...pub.findings, ...operator.findings];
  const normalized = (value) => value.trim().replace(/\.$/, '').toLowerCase();
  if (
    pub.name !== undefined &&
    operator.name !== undefined &&
    normalized(pub.name) === normalized(operator.name)
  ) {
    findings.push(
      'proxy und app: FLOVU_OPERATOR_HOST gleich FLOVU_PUBLIC_HOST (eigener Name verlangt)',
    );
  }
  return findings;
}

function proxyFindings(proxy) {
  const findings = [];
  if (!listOf(proxy.volumes).some((volume) => volume?.target === ACME_DIR)) {
    findings.push(`proxy: Zertifikatsablage ${ACME_DIR} nicht eingebunden`);
  }
  const networks = proxy.networks ?? {};
  if (networks.edge?.ipv4_address !== PROXY_EDGE_ADDRESS) {
    findings.push(`proxy: ohne feste Adresse ${PROXY_EDGE_ADDRESS} im Netz edge`);
  }
  const priority = (net) => Number(networks[net]?.gw_priority ?? 0);
  const others = Object.keys(networks).filter((net) => net !== 'public');
  if (!(priority('public') > 0) || others.some((net) => priority(net) >= priority('public'))) {
    findings.push('proxy: ohne Gateway-Vorrang (gw_priority) im Netz public');
  }
  return findings;
}

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11): CIDR-Einträge, durch Kommas getrennt, nur aus
// Zeichen, mit denen die YAML-Datei des Türstehers nicht brechen kann. Dieselbe Regel prüfen deploy/server/lib.sh und
// host/prepare-server.sh, bevor der Türsteher neu entsteht.
const OPERATOR_ALLOW_ENV = 'FLOVU_OPERATOR_ALLOW';
const OPERATOR_ALLOW_CHARS = /^[0-9a-fA-F.:/,]+$/;

function cidrOk(entry) {
  const match = /^([^/]+)\/(\d{1,3})$/.exec(entry);
  if (match === null) return false;
  const [, address, prefix] = match;
  if (isIPv4(address)) return Number(prefix) <= 32 && !/(^|\.)0\d/.test(address);
  return address.includes(':') && isIPv6(address) && Number(prefix) <= 128;
}

/**
 * Ist der aufgelöste Wert eine gültige Erlaubnisliste? Leer zählt nicht. Ohne Mindest-Präfix: Aufgelöst steht hier auch
 * die Compose-Vorgabe `0.0.0.0/0,::/0` für eine fehlende Zeile; das Mindest-Präfix prüfen die Skripte an server.env.
 */
export function operatorAllowOk(value) {
  return (
    typeof value === 'string' && OPERATOR_ALLOW_CHARS.test(value) && value.split(',').every(cidrOk)
  );
}

function operatorAllowEnvFindings(proxy) {
  const value = proxy.environment?.[OPERATOR_ALLOW_ENV];
  if (value === undefined)
    return [`proxy: ${OPERATOR_ALLOW_ENV} fehlt (Erlaubnisliste des Betreiber-Namens)`];
  return operatorAllowOk(value)
    ? []
    : [
        `proxy: ${OPERATOR_ALLOW_ENV} ist leer oder keine Liste von CIDR-Einträgen (Wert nicht gezeigt)`,
      ];
}

function foreignEnvFindings(name, environment) {
  const patterns = FOREIGN_ENV[name] ?? [];
  return Object.keys(environment ?? {})
    .filter((key) => patterns.some((pattern) => pattern.test(key)))
    .map((key) => `${name}: ${key} gehört nicht in seine Umgebung`);
}

function healthcheckTest(service) {
  const healthcheck = service.healthcheck;
  if (healthcheck === undefined || healthcheck.disable === true) return undefined;
  return listOf(healthcheck.test).map(String);
}

function appFindings(app, trustedProxy) {
  const findings = [];
  const env = app.environment ?? {};
  if (env.FLOVU_TRANSPORT !== 'proxy') findings.push('app: FLOVU_TRANSPORT nicht proxy');
  if (env.FLOVU_TRUSTED_PROXY !== trustedProxy) {
    findings.push('app: FLOVU_TRUSTED_PROXY ist nicht die feste Adresse des Türstehers');
  }
  if (env.FLOVU_HOST !== '0.0.0.0') findings.push('app: FLOVU_HOST nicht 0.0.0.0');
  if (env.PGHOST !== 'db') findings.push('app: PGHOST nicht db');
  if (env.FLOVU_APP_USER !== 'fluvo_app') findings.push('app: FLOVU_APP_USER nicht fluvo_app');
  // Der Betreiber-Bereich startet nur mit allen Feldern (ADR 0071 Punkt 1); Passwort und Schlüssel kommen aus
  // app.env und stehen in der Ausgabe von `compose config` nur als Name.
  if (env.FLOVU_OPERATOR_USER !== 'fluvo_operator') {
    findings.push('app: FLOVU_OPERATOR_USER nicht fluvo_operator');
  }
  for (const field of ['FLOVU_OPERATOR_PASSWORD', 'FLOVU_OPERATOR_TOTP_KEY']) {
    if (!(field in env)) findings.push(`app: ${field} fehlt (aus app.env)`);
  }
  const test = healthcheckTest(app);
  const port = env.FLOVU_PORT ?? '3000';
  if (
    test?.[0] !== 'CMD' ||
    test[1] !== 'node' ||
    !test.join(' ').includes(`http://127.0.0.1:${port}/api/health`)
  ) {
    findings.push('app: healthcheck fragt nicht /api/health über Node ab');
  }
  if (app.depends_on?.db?.condition !== 'service_healthy') {
    findings.push('app: depends_on wartet nicht auf die gesunde Datenbank (db)');
  }
  return findings;
}

// `-c name=wert` und `--name=wert` aus dem Befehl der Datenbank.
function postgresSettings(command) {
  const args = listOf(command).map(String);
  const settings = {};
  args.forEach((arg, index) => {
    let pair;
    if (arg === '-c') pair = args[index + 1];
    else if (arg.startsWith('-c')) pair = arg.slice(2);
    else if (arg.startsWith('--') && arg.includes('=')) pair = arg.slice(2).replaceAll('-', '_');
    const match = /^([a-z_]+)=(.*)$/.exec(pair ?? '');
    if (match !== null) settings[match[1]] = match[2];
  });
  return settings;
}

function dbFindings(db) {
  const findings = [];
  const settings = postgresSettings(db.command);
  const volumes = listOf(db.volumes);
  const boundFrom = (target, repoPath) =>
    volumes.some(
      (v) =>
        v?.type === 'bind' &&
        v.target === target &&
        v.read_only === true &&
        fromRepo(v.source, repoPath),
    );
  if (listOf(db.command)[0] !== 'postgres') findings.push('db: command startet nicht postgres');
  if (settings.hba_file === undefined) findings.push('db: hba_file nicht gesetzt');
  else if (!boundFrom(settings.hba_file, HBA_SOURCE)) {
    findings.push(`db: hba_file nicht als ${HBA_SOURCE} eingebunden`);
  }
  if (settings.password_encryption !== 'scram-sha-256') {
    findings.push('db: password_encryption nicht scram-sha-256');
  }
  if (settings.listen_addresses !== '*') findings.push('db: listen_addresses nicht *');
  for (const script of ROLE_SCRIPTS) {
    const [target, repoPath] = initScript(script);
    if (!boundFrom(target, repoPath))
      findings.push(`db: Rollen-Skript ${script} nicht eingebunden`);
  }
  if (!volumes.some((v) => v?.type === 'volume' && v.target === DATA_DIR)) {
    findings.push('db: Datenverzeichnis nicht auf benanntem Volume');
  }
  const test = healthcheckTest(db);
  if (
    test === undefined ||
    !test.join(' ').includes('pg_isready') ||
    /(?:^|\s)(?:-h|--host)(?:\s|=|$)/.test(test.join(' '))
  ) {
    findings.push('db: healthcheck fragt nicht per pg_isready über den Socket');
  }
  return findings;
}

function opsFindings(ops) {
  const findings = [];
  const env = ops.environment ?? {};
  if (env.FLOVU_OPS_CONTEXT !== 'server-container') {
    findings.push('ops: FLOVU_OPS_CONTEXT nicht server-container');
  }
  if (env.PGHOST !== 'db') findings.push('ops: PGHOST nicht db');
  return findings;
}

// Öffnen im Ernstfall: kein Netz und kein mitgestarteter Dienst, der Sicherungsordner nur lesend. Protokoll, Umgebung,
// Profil und Neustart-Regel prüfen die gemeinsamen Regeln.
function openFindings(open) {
  const findings = [];
  if (open.network_mode !== 'none') {
    findings.push(`${OPEN_SERVICE}: network_mode muss none sein (Öffnen ohne Netz)`);
  }
  const volumes = listOf(open.volumes);
  const folder = volumes.find(
    (volume) => volume?.type === 'volume' && volume.source === BACKUP_VOLUME,
  );
  if (folder === undefined) {
    findings.push(`${OPEN_SERVICE}: Sicherungsordner (Volume ${BACKUP_VOLUME}) nicht eingebunden`);
  } else if (folder.target !== open.environment?.FLOVU_BACKUP_DIR) {
    findings.push(
      `${OPEN_SERVICE}: FLOVU_BACKUP_DIR zeigt nicht auf den eingebundenen Sicherungsordner`,
    );
  }
  if (volumes.some((volume) => volume?.type === 'volume' && volume.read_only !== true)) {
    findings.push(`${OPEN_SERVICE}: Volume nicht nur lesend`);
  }
  if (Object.keys(open.depends_on ?? {}).length > 0) {
    findings.push(`${OPEN_SERVICE}: depends_on gesetzt (Öffnen startet keinen anderen Dienst)`);
  }
  return findings;
}

function probeFindings(probe) {
  const findings = tmpfsPaths(probe).includes(DATA_DIR)
    ? []
    : ['backup-probe: Datenverzeichnis nicht im Arbeitsspeicher (tmpfs)'];
  // In der Probe meldet sich niemand als fluvo_operator an; ohne den Schalter verlangte Skript 40 ein Passwort.
  if (probe.environment?.FLOVU_OPERATOR_LOGIN !== 'off') {
    findings.push('backup-probe: FLOVU_OPERATOR_LOGIN nicht off (Betreiber-Rolle ohne Anmeldung)');
  }
  return findings;
}

/**
 * Die Ausgabe von `docker compose --profile ops config --format json` gegen den Netzplan, die Härtung je
 * Dienst und das Datenbank-Image des Dockerfiles (`pins.postgis`).
 */
export function composeFindings(config, pins) {
  const findings = [];
  const services = config?.services ?? {};
  for (const name of SERVICES) {
    if (services[name] === undefined) findings.push(`Dienst ${name} fehlt`);
  }
  for (const name of Object.keys(services)) {
    if (!SERVICES.includes(name)) findings.push(`unbekannter Dienst ${name}`);
  }
  findings.push(...networkFindings(config?.networks));
  findings.push(...staticAddressFindings(services, config?.networks));

  const proxy = services.proxy;
  const trustedProxy = proxy?.networks?.edge?.ipv4_address ?? PROXY_EDGE_ADDRESS;
  for (const name of SERVICES) {
    const service = services[name];
    if (service === undefined) continue;
    findings.push(
      ...imageFindings(name, service.image, pins ?? {}),
      ...hardeningFindings(name, service),
      ...volumeFindings(name, service),
      ...restartFindings(name, service.restart),
      ...portFindings(name, service.ports),
      ...networkMembershipFindings(name, service),
      ...foreignEnvFindings(name, service.environment),
      ...extraHostsFindings(name, service),
    );
    if (RUN_ONLY_SERVICES.has(name)) {
      if (!listOf(service.profiles).includes('ops')) findings.push(`${name}: ohne Profil ops`);
    } else if (listOf(service.profiles).length > 0) {
      findings.push(`${name}: Profil gesetzt, startet sonst nicht mit up`);
    }
  }
  if (proxy !== undefined)
    findings.push(...proxyFindings(proxy), ...operatorAllowEnvFindings(proxy));
  for (const name of SERVICES.filter((service) => service !== 'proxy')) {
    if (services[name]?.environment?.[OPERATOR_ALLOW_ENV] !== undefined) {
      findings.push(`${name}: ${OPERATOR_ALLOW_ENV} gehört nur in die Umgebung des Türstehers`);
    }
  }
  findings.push(...hostFindings(services));
  if (services.app !== undefined) findings.push(...appFindings(services.app, trustedProxy));
  if (services.db !== undefined) findings.push(...dbFindings(services.db));
  if (services.ops !== undefined) findings.push(...opsFindings(services.ops));
  if (services[OPEN_SERVICE] !== undefined) findings.push(...openFindings(services[OPEN_SERVICE]));
  // Daran erkennt das Programm den Dienst des Zeitplans, dessen Ausgabe ins Protokoll geht, und lehnt das Öffnen ab.
  if (services.backup !== undefined && !services.backup.environment?.FLOVU_BACKUP_DB_HOST) {
    findings.push(
      'backup: FLOVU_BACKUP_DB_HOST fehlt (sonst öffnet auch dieser Dienst eine Sicherung)',
    );
  }
  if (services['backup-probe'] !== undefined)
    findings.push(...probeFindings(services['backup-probe']));
  return findings;
}

const ENV_FILE_NAME = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/**
 * Die Regel, wer welchen Namen in seine Umgebung bekommt (FOREIGN_ENV), ohne Docker an der Quelle von compose.yml:
 * je Dienst die Namen unter `environment` und die Namen der Umgebungsdatei aus `env_file`, gelesen aus den
 * Beispiel-Geheimnisdateien ({ Dateiname: Text }). So läuft sie in `pnpm check`; `check:server` prüft dasselbe an der
 * Ausgabe von `docker compose config`. Werte werden nie gelesen und nie genannt.
 */
export function composeSourceEnvFindings(composeText, secretFiles) {
  const services = parseYaml(composeText).services;
  const findings = [];
  for (const name of SERVICES) {
    const service = isObject(services) ? services[name] : undefined;
    if (!isObject(service)) {
      findings.push(`Dienst ${name} fehlt`);
      continue;
    }
    const environment = isObject(service.environment) ? { ...service.environment } : {};
    // Compose nimmt eine Datei, eine Liste von Dateien oder Einträge mit `path`.
    const envFiles = Array.isArray(service.env_file)
      ? service.env_file
      : typeof service.env_file === 'string'
        ? [service.env_file]
        : [];
    for (const entry of envFiles) {
      const path = isObject(entry) ? entry.path : entry;
      const file =
        String(path ?? '')
          .split('/')
          .at(-1) ?? '';
      const text = secretFiles[file];
      if (text === undefined) {
        findings.push(`${name}: Umgebungsdatei ${file} gibt es unter secrets.example nicht`);
        continue;
      }
      for (const line of text.split(/\r?\n/)) {
        const key = ENV_FILE_NAME.exec(line)?.[1];
        if (key !== undefined) environment[key] = '';
      }
    }
    findings.push(...foreignEnvFindings(name, environment));
  }
  return findings;
}

// Compose gibt nur einer fehlenden Zeile in server.env die Vorgabe „alle erlaubt“; eine leere Zeile bleibt leer und
// schließt den Betreiber-Namen (`-` ohne Doppelpunkt). Geprüft an der Quelle, denn `compose config` setzt den Wert
// schon ein.
const OPERATOR_ALLOW_SOURCE = `\${${OPERATOR_ALLOW_ENV}-0.0.0.0/0,::/0}`;

/** compose.yml: FLOVU_OPERATOR_ALLOW nur beim Türsteher, genau mit der Vorgabe für eine fehlende Zeile. */
export function operatorAllowComposeFindings(composeText) {
  const services = parseYaml(composeText).services;
  if (!isObject(services)) return ['Dienste fehlen'];
  const findings = [];
  for (const [name, service] of Object.entries(services)) {
    const environment =
      isObject(service) && isObject(service.environment) ? service.environment : {};
    const value = environment[OPERATOR_ALLOW_ENV];
    if (name === 'proxy') {
      if (value !== OPERATOR_ALLOW_SOURCE) {
        findings.push(
          `proxy: ${OPERATOR_ALLOW_ENV} nicht genau ${OPERATOR_ALLOW_SOURCE} (Vorgabe nur für eine fehlende Zeile, keine feste Adresse)`,
        );
      }
    } else if (value !== undefined) {
      findings.push(`${name}: ${OPERATOR_ALLOW_ENV} gehört nur in die Umgebung des Türstehers`);
    }
  }
  if (!('proxy' in services))
    findings.push(`proxy: Dienst fehlt, ${OPERATOR_ALLOW_ENV} nicht durchgereicht`);
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// pg_hba.conf

const HOST_TYPES = new Set(['host', 'hostssl', 'hostnossl', 'hostgssenc', 'hostnogssenc']);
const ALLOWED_METHODS = new Set(['scram-sha-256', 'peer', 'reject']);
// Rolle → Netze, aus denen sie sich anmelden darf; jede Kombination braucht ihre Zeile. Der Migrator nur aus
// seinem eigenen Netz, nie aus dem des Programms. Die Betreiber-Skripte im Umbau-Netz lesen zusätzlich als
// Laufzeitrolle (withTenant), deshalb fluvo_app auch aus migrate. Die Betreiber-Rolle nur aus dem Netz des
// Programms, in dem Betreiber-Bereich und Konto-Befehl laufen (ADR 0071 Punkt 1).
const ROLE_NETWORKS = {
  fluvo_app: ['database', 'migrate'],
  fluvo_migrator: ['migrate'],
  fluvo_backup: ['backup'],
  fluvo_operator: ['database'],
};
// Rollen, die nur die Datenbank der Anwendung erreichen dürfen (compose.yml, PGDATABASE). Die Betreiber-Rolle
// braucht weder `postgres` noch eine später angelegte Datenbank.
const ROLE_DATABASES = { fluvo_operator: 'fluvo' };

function hbaEntries(text) {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const tokens = raw.replace(/#.*$/, '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];
    const [type, database, user] = tokens;
    const line = index + 1;
    if (type === 'local') return [{ line, type, database, user, method: tokens[3] }];
    if (!HOST_TYPES.has(type)) return [{ line, type, tokens }];
    // Adresse mit Präfix (a.b.c.d/n) oder Schlüsselwort; sonst folgt die Maske als eigenes Feld.
    const address = tokens[3];
    const withMask =
      address !== undefined && /^[\d.]+$|^[0-9a-f:]+$/i.test(address) && !address.includes('/');
    const method = tokens[withMask ? 5 : 4];
    return [
      {
        line,
        type,
        database,
        user,
        address: withMask ? `${address} ${tokens[4]}` : address,
        method,
      },
    ];
  });
}

const isRejectAll = (entry) =>
  entry.method === 'reject' && entry.database === 'all' && entry.user === 'all';

/** Zugang zur Datenbank: Rollen nur aus ihrem Netz per scram-sha-256, postgres nur lokal, am Ende reject. */
export function pgHbaFindings(text, subnets) {
  const findings = [];
  const entries = hbaEntries(text);
  const seen = new Set();
  for (const entry of entries) {
    const where = `pg_hba Zeile ${entry.line}`;
    if (entry.type.startsWith('include')) {
      findings.push(`${where}: eingebundene Datei (${entry.type}) nicht erlaubt`);
      continue;
    }
    if (entry.tokens !== undefined) {
      findings.push(`${where}: unbekannte Zeilenart`);
      continue;
    }
    const user = entry.user ?? '';
    const networks = ROLE_NETWORKS[user];
    const network = networks?.find((net) => entry.address === subnets?.[net]);
    // Eine Zeile mit falschem Verfahren zählt als vorhanden: gemeldet wird das Verfahren, nicht ihr Fehlen.
    if (network !== undefined && entry.method !== 'reject') seen.add(`${user}@${network}`);
    if (!ALLOWED_METHODS.has(entry.method)) {
      findings.push(`${where}: Verfahren ${entry.method ?? '(keins)'} nicht erlaubt`);
      continue;
    }
    if (entry.method === 'reject') continue;
    if (entry.type === 'local') {
      if (user !== 'postgres') findings.push(`${where}: local nur für postgres, nicht ${user}`);
      continue;
    }
    if (user === 'postgres') {
      findings.push(`${where}: postgres nur über den Socket, nicht über das Netz`);
      continue;
    }
    if (networks === undefined) {
      findings.push(`${where}: Rolle ${user} nicht einzeln benannt oder nicht vorgesehen`);
      continue;
    }
    if (network === undefined) {
      findings.push(`${where}: ${user} nur aus dem Netz ${networks.join(' oder ')}`);
    }
    const database = ROLE_DATABASES[user];
    if (database !== undefined && entry.database !== database) {
      findings.push(`${where}: ${user} nur für die Datenbank ${database}, nicht ${entry.database}`);
    }
  }
  for (const [role, networks] of Object.entries(ROLE_NETWORKS)) {
    for (const net of networks) {
      if (!seen.has(`${role}@${net}`))
        findings.push(`pg_hba: Zeile für ${role} aus dem Netz ${net} fehlt`);
    }
  }

  const first = entries.findIndex((entry) => entry.method !== undefined && isRejectAll(entry));
  const tail = first === -1 ? [] : entries.slice(first);
  if (tail.some((entry) => entry.method !== 'reject')) {
    findings.push('pg_hba: erlaubende Zeile nach den Ablehnungen (reject)');
  }
  const rejects = tail.filter(isRejectAll);
  const covers = (type, addresses) =>
    rejects.some(
      (entry) => entry.type === type && (type === 'local' || addresses.includes(entry.address)),
    );
  if (!covers('host', ['0.0.0.0/0', 'all']))
    findings.push('pg_hba: Ablehnung (reject) für IPv4 am Ende fehlt');
  if (!covers('host', ['::/0', 'all']))
    findings.push('pg_hba: Ablehnung (reject) für IPv6 am Ende fehlt');
  if (!covers('local', [])) findings.push('pg_hba: Ablehnung (reject) für local am Ende fehlt');
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// Türsteher des Servers

// Oberste Abschnitte ohne Kommentare und Leerzeilen, je Name der eingerückte Rest als Text.
function topLevelSections(text) {
  const sections = {};
  let current;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trimEnd();
    if (line === '') continue;
    const key = /^([A-Za-z][\w-]*)\s*:/.exec(line)?.[1];
    if (key !== undefined) {
      current = key;
      sections[current] = [line];
    } else if (current !== undefined) {
      sections[current].push(line);
    }
  }
  return Object.fromEntries(
    Object.entries(sections).map(([key, lines]) => [key, lines.join('\n')]),
  );
}

const RESOLVERS = 'certificatesResolvers';

/**
 * Statische Datei des Türstehers auf dem Server: die geteilte Datei aus deploy/proxy unverändert, dazu nur
 * die Zertifikatsstelle (HTTP-Prüfung am Eingang web, Ablage unter /acme, ohne Mail-Adresse).
 */
export function serverTraefikFindings(serverText, sharedText) {
  const findings = [...staticConfigFindings(serverText)];
  const own = topLevelSections(serverText);
  const shared = topLevelSections(sharedText);
  for (const [key, text] of Object.entries(shared)) {
    if (own[key] === undefined) findings.push(`Abschnitt ${key} der geteilten Datei fehlt`);
    else if (own[key] !== text) findings.push(`Abschnitt ${key} weicht von der geteilten Datei ab`);
  }
  for (const key of Object.keys(own)) {
    if (shared[key] === undefined && key !== RESOLVERS) {
      findings.push(`zusätzlicher Abschnitt ${key} neben ${RESOLVERS}`);
    }
  }
  const resolvers = own[RESOLVERS];
  if (resolvers === undefined) return [...findings, `Abschnitt ${RESOLVERS} fehlt`];
  if (!/^\s*storage:\s*\/acme\/[^/\s]+\.json\s*$/m.test(resolvers)) {
    findings.push('Zertifikate nicht unter /acme abgelegt (storage)');
  }
  if (
    !/^\s*httpChallenge:\s*$/m.test(resolvers) ||
    !/^\s*entryPoint:\s*web\s*$/m.test(resolvers) ||
    /^\s*(?:tlsChallenge|dnsChallenge|entryPoint:\s*(?!web\s*$)\S)/m.test(resolvers)
  ) {
    findings.push('Zertifikatsstelle prüft nicht nur per httpChallenge am Eingang web');
  }
  if (/^\s*email\s*:/m.test(resolvers)) findings.push('Mail-Adresse an der Zertifikatsstelle');
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// Bindung des Türstehers an die Domain

// Der einzige erlaubte Rechnername in einer Regel: der aus der Umgebung des Türstehers.
const PUBLIC_HOST_TEMPLATE = '{{ env "FLOVU_PUBLIC_HOST" }}';
const HOST_RULE = `Host(\`${PUBLIC_HOST_TEMPLATE}\`)`;
const CERT_RESOLVER = 'letsencrypt';
const TLS_MIN_VERSIONS = new Set(['VersionTLS12', 'VersionTLS13']);

// `#{{` leitet keinen Kommentar ein, sondern einen Template-Befehl, der hinter dem `#` gültiges YAML bleibt.
const withoutComment = (line) => line.replace(/(^|\s)#(?!\{\{).*$/, '').trimEnd();

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1);
  return text;
}

function scalar(value) {
  const text = value.trim();
  if (text === '{}') return {};
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map(unquote);
  }
  return unquote(text);
}

const KEY_VALUE = /^('[^']*'|"[^"]*"|[^\s'"-][^:]*?):(?:\s+(.*))?$/;
const LIST_ITEM = /^-(?:\s|$)/;

// Nur der Teil von YAML, den die Einstellungen des Türstehers nutzen: Blöcke nach Einrückung, Listen mit
// `- `, einzeilige Listen `[a, b]`, `{}` und Werte in Anführungszeichen. Kommentare und Leerzeilen zählen
// nicht. Unbekanntes wird übersprungen, nicht geraten — die Prüfungen verlangen das Gesuchte ausdrücklich.
function parseBlock(lines, start, indent) {
  if (LIST_ITEM.test(lines[start]?.text ?? '')) {
    const list = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && LIST_ITEM.test(lines[i].text)) {
      const rest = lines[i].text.slice(1).trim();
      if (KEY_VALUE.test(rest)) {
        const inner = [{ indent: indent + 2, text: rest }, ...lines.slice(i + 1)];
        const [value, consumed] = parseBlock(inner, 0, indent + 2);
        list.push(value);
        i += consumed;
      } else {
        list.push(scalar(rest));
        i += 1;
      }
    }
    return [list, i - start];
  }
  const map = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent) {
    const match = KEY_VALUE.exec(lines[i].text);
    if (match === null) break;
    const key = unquote(match[1]);
    const value = match[2];
    i += 1;
    if (value !== undefined && value !== '') {
      map[key] = scalar(value);
    } else if (i < lines.length && lines[i].indent > indent) {
      const [nested, consumed] = parseBlock(lines, i, lines[i].indent);
      map[key] = nested;
      i += consumed;
    } else {
      map[key] = null;
    }
  }
  while (i < lines.length && lines[i].indent > indent) i += 1;
  return [map, Math.max(i - start, 1)];
}

function parseYaml(text) {
  const lines = text
    .split(/\r?\n/)
    .map(withoutComment)
    .filter((line) => line.trim() !== '')
    .map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() }));
  const root = {};
  for (let i = 0; i < lines.length;) {
    const [block, consumed] = parseBlock(lines, i, lines[i].indent);
    if (!Array.isArray(block)) Object.assign(root, block);
    i += consumed;
  }
  return root;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Ebene jeder Stelle einer Regel: Klammern zählen, Text in Backticks nicht.
function depths(rule) {
  const result = [];
  let depth = 0;
  let quoted = false;
  for (const c of rule) {
    if (c === '`') quoted = !quoted;
    else if (!quoted && c === '(') depth += 1;
    else if (!quoted && c === ')') depth -= 1;
    result.push({ c, depth, quoted });
  }
  return result;
}

// Ein Oder auf oberster Ebene neben der Host-Regel ließe den anderen Zweig ohne Namen gelten.
function hasTopLevelOr(rule) {
  const levels = depths(rule);
  return levels.some(
    ({ c, depth, quoted }, i) => !quoted && depth === 0 && c === '|' && levels[i + 1]?.c === '|',
  );
}

// `(A || B)` → `A || B`, nur wenn die erste Klammer erst am Ende schließt.
function withoutOuterParens(rule) {
  if (!rule.startsWith('(') || !rule.endsWith(')')) return rule;
  const levels = depths(rule);
  const closesEarly = levels.slice(0, -1).some(({ depth }) => depth === 0);
  return closesEarly ? rule : rule.slice(1, -1);
}

const BOUND_RULE = /^Host\(`\{\{ env "FLOVU_PUBLIC_HOST" \}\}`\)\s*&&\s*(.+)$/;
// Der Betreiber-Bereich hat einen eigenen Namen (ADR 0071 Punkt 1); seine Wege sind an ihn gebunden, in der
// geteilten Datei wie auf dem Server.
const OPERATOR_HOST_TEMPLATE = '{{ env "FLOVU_OPERATOR_HOST" }}';
const OPERATOR_HOST_RULE = `Host(\`${OPERATOR_HOST_TEMPLATE}\`)`;
const OPERATOR_BOUND_RULE = /^Host\(`\{\{ env "FLOVU_OPERATOR_HOST" \}\}`\)\s*&&\s*(.+)$/;
const HOST_TEMPLATES = new Set([PUBLIC_HOST_TEMPLATE, OPERATOR_HOST_TEMPLATE]);

function boundTo(rule, hostRule, pattern) {
  if (typeof rule !== 'string') return false;
  const text = rule.trim();
  if (text === hostRule) return true;
  const rest = pattern.exec(text)?.[1];
  return rest !== undefined && !hasTopLevelOr(rest);
}

const boundToOperator = (rule) => boundTo(rule, OPERATOR_HOST_RULE, OPERATOR_BOUND_RULE);
const boundRule = (rule) => boundTo(rule, HOST_RULE, BOUND_RULE) || boundToOperator(rule);

function sectionsOf(files, read) {
  return Object.values(files).map((text) => read(parseYaml(text)));
}

const entryPointsOf = (router) =>
  (Array.isArray(router.entryPoints) ? router.entryPoints : [router.entryPoints]).map(String);

function tlsFindings(name, tls, options) {
  if (!isObject(tls)) return [`Weg ${name}: HTTPS ohne tls und certResolver`];
  const findings = [];
  if (tls.certResolver !== CERT_RESOLVER) {
    findings.push(`Weg ${name}: tls ohne certResolver ${CERT_RESOLVER}`);
  }
  const optionName = typeof tls.options === 'string' ? tls.options : 'default';
  const option = options[optionName];
  if (!isObject(option)) {
    return [
      ...findings,
      `Weg ${name}: TLS-Einstellung ${optionName} fehlt (options mit minVersion und sniStrict)`,
    ];
  }
  if (!TLS_MIN_VERSIONS.has(String(option.minVersion ?? ''))) {
    findings.push(
      `Weg ${name}: TLS-Einstellung ${optionName} ohne minVersion VersionTLS12 oder höher`,
    );
  }
  if (String(option.sniStrict ?? '') !== 'true') {
    findings.push(`Weg ${name}: TLS-Einstellung ${optionName} ohne sniStrict: true`);
  }
  return findings;
}

/**
 * Dynamische Einstellungen des Server-Türstehers ({ Pfad: Text }, alle Dateien des eingebundenen Ordners):
 * Jeder Weg verlangt den Rechnernamen aus FLOVU_PUBLIC_HOST; jeder HTTPS-Weg holt sein Zertifikat bei der
 * Zertifikatsstelle und läuft mit TLS-Einstellungen ab 1.2 und strenger SNI.
 */
export function domainBindingFindings(files) {
  const routers = sectionsOf(files, (doc) => doc.http?.routers)
    .filter(isObject)
    .flatMap((routers) => Object.entries(routers));
  if (routers.length === 0) return ['keine Wege des Türstehers gefunden'];
  const options = Object.assign(
    {},
    ...sectionsOf(files, (doc) => doc.tls?.options).filter(isObject),
  );
  const findings = [];
  for (const [name, router] of routers) {
    if (!isObject(router)) {
      findings.push(`Weg ${name}: unlesbar`);
      continue;
    }
    if (!boundRule(router.rule)) {
      findings.push(
        `Weg ${name}: Regel ohne Host-Regel aus FLOVU_PUBLIC_HOST oder FLOVU_OPERATOR_HOST (${HOST_RULE} && …)`,
      );
    }
    if (entryPointsOf(router).every((entryPoint) => entryPoint === 'web')) continue;
    findings.push(...tlsFindings(name, router.tls, options));
  }
  return findings;
}

const restOf = (rule, pattern) => {
  const rest = typeof rule === 'string' ? pattern.exec(rule.trim())?.[1] : undefined;
  return rest === undefined ? undefined : withoutOuterParens(rest.trim());
};
const API_RULE = 'Path(`/api`) || PathPrefix(`/api/`)';
// Jede Schreibweise, unter der das Programm /api/operator sähe: Groß- und Kleinschreibung, mehrfache Schrägstriche,
// angehängte Zeichen (`;…`, `…x`). Traefik vergleicht den entschlüsselten Pfad, kodierte Zeichen fallen also mit.
const OPERATOR_API_RULE = 'PathRegexp(`(?i)^/+api/+operator`)';
// Eine Erlaubnisliste, auf die kein Absender passt: Traefik antwortet 403.
const NOBODY = ['255.255.255.255/32'];
const ALL_PATHS = 'PathPrefix(`/`)';
const RESTAURANT_LIMITS = ['limit-general', 'limit-printer'];

/**
 * Wege des Betreiber-Bereichs (ADR 0071 Punkt 1) in den dynamischen Einstellungen des Server-Türstehers: unter
 * FLOVU_OPERATOR_HOST ein HTTPS-Weg zum Programm mit HSTS und eigenem Bremstopf, auf Port 80 Umleitung und
 * Ablehnung von /api wie bei den Restaurants; kein Weg der Restaurants im Topf des Betreiber-Bereichs; unter
 * FLOVU_PUBLIC_HOST endet /api/operator im leeren Dienst des Türstehers.
 */
export function operatorRouteFindings(files) {
  const routers = sectionsOf(files, (doc) => doc.http?.routers)
    .filter(isObject)
    .flatMap((routers) => Object.entries(routers))
    .filter(([, router]) => isObject(router));
  const middlewares = Object.assign(
    {},
    ...sectionsOf(files, (doc) => doc.http?.middlewares).filter(isObject),
  );
  const findings = [];
  const on = (router, entryPoint) => entryPointsOf(router).includes(entryPoint);
  const uses = (router) => listOf(router.middlewares).map(String);
  const operatorRouters = routers.filter(([, router]) => boundToOperator(router.rule));

  for (const [name, router] of routers) {
    if (operatorRouters.some(([other]) => other === name)) continue;
    if (uses(router).includes('limit-operator')) {
      findings.push(`Weg ${name}: Bremstopf limit-operator gehört dem Betreiber-Bereich`);
    }
  }

  const https = operatorRouters.filter(
    ([, router]) =>
      on(router, 'websecure') &&
      router.service === 'fluvo' &&
      restOf(router.rule, OPERATOR_BOUND_RULE) === ALL_PATHS,
  );
  if (https.length === 0) {
    findings.push(
      `kein HTTPS-Weg unter FLOVU_OPERATOR_HOST zum Programm (${ALL_PATHS}, Dienst fluvo)`,
    );
  }
  for (const [name, router] of operatorRouters.filter(([, r]) => on(r, 'websecure'))) {
    const used = uses(router);
    if (!used.includes('hsts')) findings.push(`Weg ${name}: ohne hsts`);
    if (!used.includes('limit-operator')) {
      findings.push(`Weg ${name}: ohne eigenen Bremstopf limit-operator`);
    }
    for (const limit of RESTAURANT_LIMITS.filter((l) => used.includes(l))) {
      findings.push(`Weg ${name}: Bremstopf ${limit} gehört den Restaurants`);
    }
  }

  const plain = (rest, middleware) =>
    operatorRouters.some(
      ([, router]) =>
        on(router, 'web') &&
        router.service === 'noop@internal' &&
        restOf(router.rule, OPERATOR_BOUND_RULE) === rest &&
        uses(router).join(',') === middleware,
    );
  if (!plain(ALL_PATHS, 'to-https')) {
    findings.push('Klartext unter FLOVU_OPERATOR_HOST wird nicht auf HTTPS umgeleitet (to-https)');
  }
  if (!plain(API_RULE, 'reject-plaintext')) {
    findings.push(
      '/api ohne HTTPS unter FLOVU_OPERATOR_HOST wird nicht abgelehnt (reject-plaintext)',
    );
  }

  const limit = middlewares['limit-operator'];
  if (!isObject(limit) || !isObject(limit.rateLimit)) {
    findings.push('Bremstopf limit-operator fehlt');
  } else if (String(limit.rateLimit.sourceCriterion?.ipStrategy?.ipv6Subnet ?? '') !== '64') {
    findings.push('Bremstopf limit-operator kürzt IPv6 nicht auf /64');
  }

  const blocks = routers.filter(
    ([, router]) =>
      on(router, 'websecure') &&
      router.service === 'noop@internal' &&
      restOf(router.rule, BOUND_RULE) === OPERATOR_API_RULE,
  );
  if (blocks.length === 0) {
    findings.push(
      `unter FLOVU_PUBLIC_HOST endet /api/operator nicht im leeren Dienst des Türstehers (noop@internal, Regel ${OPERATOR_API_RULE})`,
    );
  }
  // Der leere Dienst allein antwortet 418 und verlässt sich darauf, dass nichts weiterreicht; die Sperre lehnt selbst
  // ab (403).
  for (const [name, router] of blocks) {
    if (!uses(router).includes('reject-operator-path')) {
      findings.push(`Weg ${name}: sperrt /api/operator ohne die Ablehnung reject-operator-path`);
    }
  }
  const reject = middlewares['reject-operator-path'];
  const range =
    isObject(reject) && isObject(reject.ipAllowList) ? listOf(reject.ipAllowList.sourceRange) : [];
  if (range.map(String).join(',') !== NOBODY.join(',')) {
    findings.push(
      `Ablehnung reject-operator-path fehlt oder lässt Absender durch (erwartet ipAllowList ${NOBODY.join(', ')})`,
    );
  }
  // Ohne Angabe ordnet Traefik nach der Länge der Regel. Hinge die Sperre daran, ginge ihr ein späterer allgemeiner Weg
  // mit längerer Regel vor. Deshalb trägt die Sperre als einziger Weg unter dem Restaurant-Namen eine feste Priorität:
  // über jedem Restaurant-Weg und unter den Betreiber-Wegen, denn in der geteilten Datei fehlt ihr die Host-Regel, und
  // dort sperrte sie sonst auch den Betreiber-Namen.
  const blockNames = new Set(blocks.map(([name]) => name));
  for (const [name, router] of routers) {
    if (blockNames.has(name)) continue;
    if (restOf(router.rule, BOUND_RULE) !== undefined && router.priority !== undefined) {
      findings.push(
        `Weg ${name}: ausdrückliche Priorität unter FLOVU_PUBLIC_HOST könnte die Sperre von /api/operator überstimmen`,
      );
    }
  }
  const restaurantRouters = routers.filter(
    ([name, router]) =>
      !blockNames.has(name) &&
      on(router, 'websecure') &&
      restOf(router.rule, BOUND_RULE) !== undefined,
  );
  const operatorHttps = operatorRouters.filter(([, router]) => on(router, 'websecure'));
  for (const [name, router] of blocks) {
    const own = explicitPriority(router);
    if (own === undefined) {
      findings.push(
        `Weg ${name}: ohne feste Priorität; die Sperre von /api/operator hinge an der Länge ihrer Regel`,
      );
      continue;
    }
    for (const [other, restaurant] of restaurantRouters) {
      const theirs = effectivePriority(restaurant);
      if (!(own > theirs)) {
        findings.push(`Weg ${name}: Priorität ${own} nicht über Weg ${other} (${theirs})`);
      }
    }
    for (const [other, operator] of operatorHttps) {
      const theirs = effectivePriority(operator);
      if (!(own < theirs)) {
        findings.push(
          `Weg ${name}: Priorität ${own} nicht unter Betreiber-Weg ${other} (${theirs})`,
        );
      }
    }
  }
  findings.push(...operatorAllowFindings(files, routers, middlewares));
  return findings;
}

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11), Text der Definition ohne die Einrückung ihres
// Namens. Die Einträge kommen nur aus FLOVU_OPERATOR_ALLOW, jeder in Anführungszeichen, ohne Vorgabe im Template: Ein
// leerer oder ungültiger Wert legt den Weg still, statt ihn zu öffnen. Ein Eintrag mit anderen Zeichen als denen einer
// CIDR wird im Template durch 255.255.255.255/32 ersetzt, auf den kein Absender passt — der einzige feste Eintrag: So
// bricht ein Wert, der an den Skripten vorbeikommt, nie die YAML-Datei; zu ist nur der Platz des ersetzten Eintrags,
// die übrigen gelten weiter. Kein ipStrategy, es zählt die Socket-Adresse.
const OPERATOR_ALLOW = 'operator-allow';
const OPERATOR_ALLOW_TEMPLATE = [
  'operator-allow:',
  '  ipAllowList:',
  '    sourceRange:',
  '      #{{ range splitList "," (env "FLOVU_OPERATOR_ALLOW") }}',
  `      - '{{ if regexMatch "^[0-9a-fA-F.:/]+$" . }}{{ . }}{{ else }}255.255.255.255/32{{ end }}'`,
  '      #{{ end }}',
];

function operatorAllowDefinitions(files) {
  const blocks = [];
  for (const text of Object.values(files)) {
    const lines = text
      .split(/\r?\n/)
      .map(withoutComment)
      .filter((line) => line.trim() !== '');
    lines.forEach((line, index) => {
      const head = /^(\s*)operator-allow\s*:\s*$/.exec(line);
      if (head === null) return;
      const indent = head[1].length;
      const block = [line.slice(indent)];
      for (const next of lines.slice(index + 1)) {
        if (next.length - next.trimStart().length <= indent) break;
        block.push(next.slice(indent));
      }
      blocks.push(block);
    });
  }
  return blocks;
}

function operatorAllowFindings(files, routers, middlewares) {
  const findings = [];
  const uses = (router) => listOf(router.middlewares).map(String);
  // Ohne Angabe gilt ein Weg auf allen Eingängen, also auch auf HTTPS.
  const https = (router) =>
    router.entryPoints === undefined ||
    router.entryPoints === null ||
    entryPointsOf(router).includes('websecure');
  const onOperatorName = (router) =>
    typeof router.rule === 'string' && router.rule.includes('FLOVU_OPERATOR_HOST');
  const guarded = routers.filter(([, router]) => https(router) && onOperatorName(router));

  for (const [name, router] of routers) {
    const used = uses(router);
    if (guarded.some(([other]) => other === name)) {
      if (!used.includes(OPERATOR_ALLOW)) {
        findings.push(
          `Weg ${name}: HTTPS unter FLOVU_OPERATOR_HOST ohne Erlaubnisliste ${OPERATOR_ALLOW}`,
        );
      } else if (
        used.includes('limit-operator') &&
        used.indexOf(OPERATOR_ALLOW) > used.indexOf('limit-operator')
      ) {
        findings.push(
          `Weg ${name}: ${OPERATOR_ALLOW} erst nach limit-operator; die Liste gehört davor`,
        );
      }
    } else if (used.includes(OPERATOR_ALLOW)) {
      findings.push(
        `Weg ${name}: trägt ${OPERATOR_ALLOW}, die gehört nur an die HTTPS-Wege unter FLOVU_OPERATOR_HOST`,
      );
    }
  }

  // Ein HTTPS-Weg ohne Bindung an den Restaurant-Namen trifft auch den Betreiber-Namen; mit höherer Priorität ginge er
  // dem Betreiber-Weg und damit der Liste vor.
  const lowest = Math.min(...guarded.map(([, router]) => effectivePriority(router)));
  for (const [name, router] of routers) {
    if (!https(router) || onOperatorName(router) || boundTo(router.rule, HOST_RULE, BOUND_RULE))
      continue;
    if (effectivePriority(router) >= lowest) {
      findings.push(
        `Weg ${name}: ohne Host-Regel und mit Priorität ab ${lowest}; träfe den Namen aus FLOVU_OPERATOR_HOST ohne ${OPERATOR_ALLOW}`,
      );
    }
  }

  const definitions = operatorAllowDefinitions(files);
  if (definitions.length !== 1 || !isObject(middlewares[OPERATOR_ALLOW])) {
    findings.push(
      `Erlaubnisliste ${OPERATOR_ALLOW}: ${definitions.length === 0 ? 'fehlt' : `${definitions.length}-mal definiert, erwartet genau einmal`} (unter http.middlewares)`,
    );
  }
  for (const block of definitions) {
    const text = block.join('\n');
    if (/\bipStrategy\b/.test(text)) {
      findings.push(
        `Erlaubnisliste ${OPERATOR_ALLOW}: ipStrategy gesetzt; es zählt nur die Socket-Adresse (ADR 0061 Punkt 2)`,
      );
    }
    if (text !== OPERATOR_ALLOW_TEMPLATE.join('\n')) {
      findings.push(
        `Erlaubnisliste ${OPERATOR_ALLOW}: Einträge nicht genau aus FLOVU_OPERATOR_ALLOW per Template (keine feste Adresse, keine Vorgabe, jeder Eintrag in Anführungszeichen, Zeichenprüfung mit Ersatz 255.255.255.255/32)`,
      );
    }
  }
  return findings;
}

/**
 * Traefik setzt Templates in der ganzen Datei ein, auch in Kommentaren: Ein `{{` im Kommentar wäre ein Befehl, und ein
 * ungültiger verwirft die ganze Datei samt den Wegen der Restaurants. Erlaubt ist `{{` nur in Werten und als
 * Template-Befehl direkt hinter einem `#` am Zeilenanfang. Der Befund nennt nur die Datei.
 */
export function templateCommentFindings(files) {
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    const bad = text.split(/\r?\n/).some((line) => {
      const comment = /(^|\s)#(.*)$/.exec(line);
      if (comment === null) return false;
      if (/^\s*#\{\{/.test(line)) return false;
      return comment[2].includes('{{');
    });
    if (bad) findings.push(`${path}: {{ in einem Kommentar (Traefik setzt dort ein)`);
  }
  return findings;
}

// Eine Priorität, die Traefik als ganze Zahl annimmt; alles andere zählt als fehlend.
function explicitPriority(router) {
  if (router.priority === undefined || router.priority === null) return undefined;
  const text = String(router.priority).trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : undefined;
}

// Ohne Angabe die Länge der Regel (Traefik v3).
const effectivePriority = (router) =>
  explicitPriority(router) ?? (typeof router.rule === 'string' ? router.rule.length : 0);

// Fest eingetragene Rechnernamen: in Host-, HostSNI- und HostRegexp-Regeln, in Zertifikats-Domains, als Wert
// von FLOVU_PUBLIC_HOST (Compose oder Umgebungsdatei) und in extra_hosts. Erlaubt sind nur Verweise auf die
// Einstellung.
const RULE_HOSTS = /\bHost(?:SNI|Regexp)?\(\s*`([^`]*)`/g;
const CERT_DOMAIN = /^\s*(?:-\s*)?(?:main|sans)\s*:\s*(.*)$/;
const LIST_VALUE = /^\s*-\s*\S/;
const PUBLIC_HOST_VALUE = /^\s*(?:-\s*)?['"]?FLOVU_(?:PUBLIC|OPERATOR)_HOST['"]?\s*[:=]\s*(.*)$/;
const hasTemplate = (text) => [...HOST_TEMPLATES].some((template) => text.includes(template));
const EXTRA_HOST =
  /^\s*-\s*['"]?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\.?[:=](?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-f:]+\]?)['"]?\s*$/i;

const isReference = (value) => /^['"]?\$/.test(value.trim());

/** Rechnernamen, die fest in einer Datei unter deploy/ stehen ({ Pfad: Text }); der Befund nennt nur die Datei. */
export function hostNameFindings(files) {
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    let found = false;
    let inSans = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = withoutComment(raw);
      if (line.trim() === '') continue;
      for (const [, host] of line.matchAll(RULE_HOSTS)) {
        if (!HOST_TEMPLATES.has(host.trim())) found = true;
      }
      const domain = CERT_DOMAIN.exec(line);
      if (domain !== null) {
        const value = domain[1].trim();
        inSans = value === '';
        if (value !== '' && !hasTemplate(value)) found = true;
      } else if (inSans && LIST_VALUE.test(line)) {
        if (!hasTemplate(line)) found = true;
      } else {
        inSans = false;
      }
      const value = PUBLIC_HOST_VALUE.exec(line)?.[1]?.trim();
      if (value !== undefined && value !== '' && !isReference(value)) found = true;
      if (EXTRA_HOST.test(line)) found = true;
    }
    if (found) {
      findings.push(
        `${path}: fest eingetragener Rechnername (nur aus FLOVU_PUBLIC_HOST oder FLOVU_OPERATOR_HOST)`,
      );
    }
  }
  return findings;
}

// Die Bindung an die Domain aus dem Text nehmen: Host-Regel vor dem Rest, Zertifikatsstelle an den Wegen, die
// TLS-Einstellungen. Übrig bleibt, was in der geteilten Datei steht — ohne Kommentare und Leerzeilen.
function withoutDomainBinding(text) {
  const lines = text
    .split(/\r?\n/)
    .map(withoutComment)
    .filter((line) => line.trim() !== '');
  const out = [];
  let inTopLevelTls = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line)) inTopLevelTls = /^tls\s*:/.test(line);
    if (inTopLevelTls) continue;
    const rule = /^(\s*rule:\s*')(.*)'$/.exec(line);
    const rest = rule === null ? undefined : BOUND_RULE.exec(rule[2])?.[1];
    if (rule !== null && rest !== undefined) {
      out.push(`${rule[1]}${withoutOuterParens(rest)}'`);
      continue;
    }
    const tls = /^(\s*)tls:$/.exec(line);
    const resolver = new RegExp(`^${tls?.[1] ?? ''}\\s+certResolver:\\s*${CERT_RESOLVER}$`);
    if (tls !== null && resolver.test(lines[i + 1] ?? '')) {
      out.push(`${tls[1]}tls: {}`);
      i += 1;
      continue;
    }
    out.push(line);
  }
  return out;
}

/**
 * Wege des Server-Türstehers gegen die geteilten aus deploy/proxy: bis auf die Bindung an die Domain gleich.
 * Der Befund nennt die erste abweichende Zeile, gezählt ohne Kommentare und Leerzeilen.
 */
export function serverDynamicFindings(serverText, sharedText) {
  const own = withoutDomainBinding(serverText);
  const shared = withoutDomainBinding(sharedText);
  const length = Math.max(own.length, shared.length);
  for (let i = 0; i < length; i += 1) {
    if (own[i] !== shared[i]) {
      return [`Wege des Servers weichen ab Zeile ${i + 1} (ohne Kommentare) von deploy/proxy ab`];
    }
  }
  return [];
}

// ---------------------------------------------------------------------------------------------------
// Host-Dateien

// Ohne userland-proxy sieht der Türsteher die echte Absender-Adresse, auch über IPv6 (ip6tables). Protokolle
// gehen ins Journal mit fester Aufbewahrung; ein Neustart des Docker-Dienstes startet die Container neu.
const DAEMON = {
  'userland-proxy': false,
  ip6tables: true,
  'log-driver': 'journald',
  'live-restore': false,
  'no-new-privileges': true,
};

/** /etc/docker/daemon.json des Servers. */
export function daemonJsonFindings(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return ['daemon.json ist kein gültiges JSON'];
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return ['daemon.json ist kein JSON-Objekt'];
  }
  return Object.entries(DAEMON)
    .filter(([key, expected]) => value[key] !== expected)
    .map(([key, expected]) => `daemon.json: ${key} muss ${JSON.stringify(expected)} sein`);
}

/** Drop-in für journald: Aufbewahrung begrenzt nach Zeit und Platz, Ablage auf der Platte. */
export function journaldFindings(text) {
  const findings = [];
  const journal = {};
  let section;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header !== null) {
      section = header[1];
      continue;
    }
    const match = /^([A-Za-z]+)\s*=\s*(.*)$/.exec(line);
    if (match === null) findings.push(`journald: Zeile ohne Schlüssel=Wert`);
    else if (section !== 'Journal') findings.push(`journald: ${match[1]} außerhalb von [Journal]`);
    else journal[match[1]] = match[2].trim();
  }
  const retention = journal.MaxRetentionSec ?? '';
  if (retention === '' || /^0+[a-z]*$/i.test(retention)) {
    findings.push('journald: MaxRetentionSec fehlt oder ist 0');
  }
  if ((journal.SystemMaxUse ?? '') === '') findings.push('journald: SystemMaxUse fehlt');
  if (journal.Storage !== 'persistent') findings.push('journald: Storage nicht persistent');
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// Beispiel-Geheimnisdateien

const SECRET_FILES = ['app.env', 'db.env', 'ops.env', 'backup.env', 'backup-probe.env'];

/** deploy/server/secrets.example: nur Namen ohne Werte; jede Datei ohne Zugänge, die ihrem Dienst fremd sind. */
export function secretsExampleFindings(files) {
  const findings = [];
  for (const file of SECRET_FILES) {
    if (files?.[file] === undefined) findings.push(`Beispiel-Datei ${file} fehlt`);
  }
  for (const [file, text] of Object.entries(files ?? {})) {
    text.split(/\r?\n/).forEach((raw, index) => {
      const line = raw.trim();
      if (line === '' || line.startsWith('#')) return;
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (match === null) {
        findings.push(`${file} Zeile ${index + 1}: keine Zuweisung NAME=`);
        return;
      }
      const [, name, value] = match;
      if (value !== '') findings.push(`${file}: ${name} hat einen Wert`);
      const service = SECRET_FILE_SERVICE[file];
      const foreign = FOREIGN_ENV[service] ?? [];
      if (file === 'app.env' && foreign.some((pattern) => pattern.test(name))) {
        findings.push(`${file}: ${name} gehört nicht zum Programm`);
      } else if (foreign.some((pattern) => pattern.test(name))) {
        findings.push(`${file}: ${name} gehört nicht zum Dienst ${service}`);
      }
    });
  }
  return findings;
}

/** Einzige Ausnahme vom reinen Prüfen: liest alle Dateien unter deploy/ als { 'deploy/…': Text }, Pfade mit Schrägstrich. */
export function deployFiles(root) {
  const files = {};
  const walk = (relative) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else files[path] = readFileSync(join(root, path), 'utf8');
    }
  };
  walk('deploy');
  return files;
}

/**
 * Alte Einstellungsnamen in deploy/ (ADR 0063). Compose liest aus der Umgebung des Rechners, der Türsteher
 * aus seinem Template — dort greift keine Startsperre, ein alter Name fiele still auf die Vorgabe zurück.
 */
// Die Sperrliste des Deploy-Befehls nennt die alten Namen, damit er an ihnen abbricht; sie ist kein Gebrauch.
const LEGACY_NAME_LIST = 'deploy/server/legacy-env-names.txt';

export function legacyNameFindings(files) {
  const findings = [];
  for (const [path, text] of Object.entries(files)) {
    if (path === LEGACY_NAME_LIST) continue;
    const names = new Set(
      findLegacyEnvNames(
        Object.fromEntries([...text.matchAll(/FLUVO_[A-Z0-9_]+/g)].map(([name]) => [name, ''])),
      ),
    );
    for (const name of names)
      findings.push(`${path}: alter Name ${name}, heißt jetzt ${newNameOf(name)}`);
  }
  return findings;
}
