// Reine Bausteine von `pnpm check:server`: die Server-Aufstellung aus deploy/server prüfen (ADR 0059, 0061,
// 0062). Kein Docker, kein Netz — das macht cli.mjs. Jede Funktion gibt eine Liste von Befunden zurück; leer
// heißt bestanden. Befunde nennen Dienste, Netze, Schlüssel und Variablennamen, nie den Wert einer Variablen:
// in der Compose-Ausgabe stehen auf dem Server die Geheimnisse. Den Zugang zur Datenbank prüft pg-hba-check.mjs, die
// Wege des Türstehers proxy-routes-check.mjs.
import { readFileSync, readdirSync } from 'node:fs';
import { isIPv4, isIPv6 } from 'node:net';
import { join } from 'node:path';
import { findLegacyEnvNames, newNameOf } from '../legacy-env/legacy-env.mjs';
import { dockerfileImage } from '../pin-check/pin-check.mjs';
import { isObject, listOf, parseYaml } from './settings-yaml.mjs';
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
