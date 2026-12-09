// Reine Bausteine von `pnpm check:server`: die Server-Aufstellung aus deploy/server prüfen (ADR 0059, 0061,
// 0062). Kein Docker, kein Netz — das macht cli.mjs. Jede Funktion gibt eine Liste von Befunden zurück; leer
// heißt bestanden. Befunde nennen Dienste, Netze, Schlüssel und Variablennamen, nie den Wert einer Variablen:
// in der Compose-Ausgabe stehen auf dem Server die Geheimnisse.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findLegacyEnvNames, newNameOf } from '../legacy-env/legacy-env.mjs';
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

const SERVICES = ['proxy', 'app', 'db', 'backup', 'backup-probe', 'ops'];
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
// Nur diese Dienste halten Daten über einen Neustart: Zertifikate, Datenbank, Sicherungsordner.
const NAMED_VOLUME_SERVICES = new Set(['proxy', 'db', 'backup']);
// Die Zertifikatsablage darf ein beschreibbarer Ordner des Servers sein: ein neues benanntes Volume gehörte
// root, und der Türsteher läuft ohne Root.
const ACME_DIR = '/acme';

// Zugänge, die nicht in die Umgebung eines Dienstes gehören. Das Programm kennt nur fluvo_app; PGUSER und
// PGPASSWORD ließen node-pg still auf eine andere Rolle ausweichen.
// Zugang der Betreiber-Rolle fluvo_operator (ADR 0069 A). Für `app` wird das bewusst gelockert, sobald es
// Betreiber-Routen gibt — dann braucht das Programm ihn für seinen eigenen Betreiber-Pool.
const OPERATOR_ROLE_ACCESS = /^FLOVU_OPERATOR_(?:USER|PASSWORD)$/;
const FOREIGN_TO_APP = [
  /^POSTGRES_/,
  /^FLOVU_MIGRATOR_/,
  /^FLOVU_BACKUP_/,
  /^FLOVU_OPERATOR_KEY$/,
  OPERATOR_ROLE_ACCESS,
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
    /^PGPASSWORD$/,
  ],
  ops: [OPERATOR_ROLE_ACCESS],
  // Name der Rolle und der Schalter FLOVU_OPERATOR_LOGIN braucht Skript 40 dort; ein Passwort nie (ohne Anmeldung).
  'backup-probe': [/^FLOVU_OPERATOR_PASSWORD$/],
  proxy: [/PASSWORD/, /SECRET/, /_KEY$/, /TOKEN/, /^POSTGRES_/, /^PG/],
  // Ohne Anmeldung legt Skript 40 die Betreiber-Rolle nur in der Probe an (ADR 0069 A); in der Datenbank muss sie
  // sich anmelden können.
  db: [/^FLOVU_OPERATOR_LOGIN$/],
};

const DIGEST_PINNED = /^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/;
const PINNED_POSTGIS = /^postgis\/postgis:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/;

/** Das PostGIS-Image aus dem `ARG POSTGIS_IMAGE` des Dockerfiles — nur mit Tag und Digest. */
export function postgisImageFromDockerfile(text) {
  const image = /^ARG POSTGIS_IMAGE=(\S+)\s*$/m.exec(text)?.[1];
  return image !== undefined && PINNED_POSTGIS.test(image) ? image : undefined;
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
    return image === pins.traefik ? [] : ['proxy: image nicht das festgeschriebene Traefik-Image'];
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
    if (service[key] !== undefined && service[key] !== null)
      findings.push(`${name}: ${key} gesetzt`);
  }
  findings.push(...loggingFindings(name, service.logging));
  return findings;
}

// Nur der Betreiber-Container schaltet sein Protokoll ab: Seine Ausgabe kann Einladungs-Links und Drucker-Schlüssel
// tragen und darf nie ins journald (ADR 0057, ADR 0064). Alle anderen behalten die Einstellung des Docker-Dienstes.
function loggingFindings(name, logging) {
  if (name === 'ops') {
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
  if (name === 'ops') {
    return restart === undefined || restart === 'no'
      ? []
      : ['ops: restart gesetzt (läuft nur per run --rm)'];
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
        findings.push(`Netz ${net}: ohne ip_range, die feste Adresse von ${name} wird auch frei vergeben`);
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
function publicHostFindings(services) {
  const findings = [];
  const names = [];
  for (const name of ['proxy', 'app']) {
    if (services[name] === undefined) continue;
    const value = services[name].environment?.FLOVU_PUBLIC_HOST;
    if (typeof value !== 'string' || value.trim() === '') {
      findings.push(`${name}: FLOVU_PUBLIC_HOST fehlt oder ist leer`);
    } else {
      names.push(value);
    }
  }
  if (names.length === 2 && names[0] !== names[1]) {
    findings.push('proxy und app: verschiedene Werte für FLOVU_PUBLIC_HOST');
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
  if (!listOf(ops.profiles).includes('ops')) findings.push('ops: ohne Profil ops');
  if (env.FLOVU_OPS_CONTEXT !== 'server-container') {
    findings.push('ops: FLOVU_OPS_CONTEXT nicht server-container');
  }
  if (env.PGHOST !== 'db') findings.push('ops: PGHOST nicht db');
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
 * Dienst und die Image-Pins (`pins.postgis`, `pins.traefik`).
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
    if (name !== 'ops' && listOf(service.profiles).length > 0) {
      findings.push(`${name}: Profil gesetzt, startet sonst nicht mit up`);
    }
  }
  if (proxy !== undefined) findings.push(...proxyFindings(proxy));
  findings.push(...publicHostFindings(services));
  if (services.app !== undefined) findings.push(...appFindings(services.app, trustedProxy));
  if (services.db !== undefined) findings.push(...dbFindings(services.db));
  if (services.ops !== undefined) findings.push(...opsFindings(services.ops));
  if (services['backup-probe'] !== undefined)
    findings.push(...probeFindings(services['backup-probe']));
  return findings;
}

// ---------------------------------------------------------------------------------------------------
// pg_hba.conf

const HOST_TYPES = new Set(['host', 'hostssl', 'hostnossl', 'hostgssenc', 'hostnogssenc']);
const ALLOWED_METHODS = new Set(['scram-sha-256', 'peer', 'reject']);
// Rolle → Netze, aus denen sie sich anmelden darf; jede Kombination braucht ihre Zeile. Der Migrator nur aus
// seinem eigenen Netz, nie aus dem des Programms. Die Betreiber-Skripte im Umbau-Netz lesen zusätzlich als
// Laufzeitrolle (withTenant), deshalb fluvo_app auch aus migrate.
const ROLE_NETWORKS = {
  fluvo_app: ['database', 'migrate'],
  fluvo_migrator: ['migrate'],
  fluvo_backup: ['backup'],
};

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

const withoutComment = (line) => line.replace(/(^|\s)#.*$/, '').trimEnd();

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
  for (let i = 0; i < lines.length; ) {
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

function boundRule(rule) {
  if (typeof rule !== 'string') return false;
  const text = rule.trim();
  if (text === HOST_RULE) return true;
  const rest = BOUND_RULE.exec(text)?.[1];
  return rest !== undefined && !hasTopLevelOr(rest);
}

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
    findings.push(`Weg ${name}: TLS-Einstellung ${optionName} ohne minVersion VersionTLS12 oder höher`);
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
  const options = Object.assign({}, ...sectionsOf(files, (doc) => doc.tls?.options).filter(isObject));
  const findings = [];
  for (const [name, router] of routers) {
    if (!isObject(router)) {
      findings.push(`Weg ${name}: unlesbar`);
      continue;
    }
    if (!boundRule(router.rule)) {
      findings.push(`Weg ${name}: Regel ohne Host-Regel aus FLOVU_PUBLIC_HOST (${HOST_RULE} && …)`);
    }
    if (entryPointsOf(router).every((entryPoint) => entryPoint === 'web')) continue;
    findings.push(...tlsFindings(name, router.tls, options));
  }
  return findings;
}

// Fest eingetragene Rechnernamen: in Host-, HostSNI- und HostRegexp-Regeln, in Zertifikats-Domains, als Wert
// von FLOVU_PUBLIC_HOST (Compose oder Umgebungsdatei) und in extra_hosts. Erlaubt sind nur Verweise auf die
// Einstellung.
const RULE_HOSTS = /\bHost(?:SNI|Regexp)?\(\s*`([^`]*)`/g;
const CERT_DOMAIN = /^\s*(?:-\s*)?(?:main|sans)\s*:\s*(.*)$/;
const LIST_VALUE = /^\s*-\s*\S/;
const PUBLIC_HOST_VALUE = /^\s*(?:-\s*)?['"]?FLOVU_PUBLIC_HOST['"]?\s*[:=]\s*(.*)$/;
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
        if (host.trim() !== PUBLIC_HOST_TEMPLATE) found = true;
      }
      const domain = CERT_DOMAIN.exec(line);
      if (domain !== null) {
        const value = domain[1].trim();
        inSans = value === '';
        if (value !== '' && !value.includes(PUBLIC_HOST_TEMPLATE)) found = true;
      } else if (inSans && LIST_VALUE.test(line)) {
        if (!line.includes(PUBLIC_HOST_TEMPLATE)) found = true;
      } else {
        inSans = false;
      }
      const value = PUBLIC_HOST_VALUE.exec(line)?.[1]?.trim();
      if (value !== undefined && value !== '' && !isReference(value)) found = true;
      if (EXTRA_HOST.test(line)) found = true;
    }
    if (found) findings.push(`${path}: fest eingetragener Rechnername (nur aus FLOVU_PUBLIC_HOST)`);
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

/** deploy/server/secrets.example: nur Namen ohne Werte; die Datei des Programms ohne fremde Zugänge. */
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
      if (file === 'app.env' && FOREIGN_TO_APP.some((pattern) => pattern.test(name))) {
        findings.push(`${file}: ${name} gehört nicht zum Programm`);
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
    const names = new Set(findLegacyEnvNames(Object.fromEntries(
      [...text.matchAll(/FLUVO_[A-Z0-9_]+/g)].map(([name]) => [name, '']),
    )));
    for (const name of names) findings.push(`${path}: alter Name ${name}, heißt jetzt ${newNameOf(name)}`);
  }
  return findings;
}
