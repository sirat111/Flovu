import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PROXY_EDGE_ADDRESS,
  SERVER_NETWORKS,
  composeFindings,
  composeSourceEnvFindings,
  postgisImageFromDockerfile,
  subnetsFromCompose,
} from './server-check.mjs';
import { expectOnly, naming } from './findings.test-support.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

// Dienstnamen so, dass `app` nicht in `fluvo_app` und `backup` nicht in `backup-probe` gefunden wird.
const NAME = {
  proxy: '\\bproxy\\b',
  app: '\\bapp\\b',
  db: '\\bdb\\b',
  backup: '\\bbackup\\b(?!-)',
  'backup-open': '\\bbackup-open\\b',
  'backup-probe': '\\bbackup-probe\\b',
  ops: '\\bops\\b',
  public: '\\bpublic\\b',
  edge: '\\bedge\\b',
  database: '\\bdatabase\\b',
  probe: '(?<!backup-)\\bprobe\\b',
  'backup-egress': '\\bbackup-egress\\b',
  migrate: '\\bmigrate\\b',
};

// Erkennbar unechte Fassungen und Digests: Die Prüfung hängt an der Form, nicht an der heutigen Fassung.
const POSTGIS = `postgis/postgis:99-9.9@sha256:${'d'.repeat(64)}`;
const TRAEFIK = `traefik:v99.9.9@sha256:${'e'.repeat(64)}`;
const PINS = { postgis: POSTGIS };
// Rechnername aus der Server-Umgebung (erfunden); Compose setzt ihn bei `config` ein.
const PUBLIC_HOST = 'test.flovu.test';
// Eigener Rechnername des Betreiber-Bereichs (ADR 0071 Punkt 1), ebenso erfunden.
const OPERATOR_HOST = 'betrieb.flovu.test';
const built = (name) => `registry.fluvo.test/${name}:0.0.0-check@sha256:${'a'.repeat(64)}`;
const SERVICES = ['proxy', 'app', 'db', 'backup', 'backup-open', 'backup-probe', 'ops'];
// Nur per `run --rm` und ohne Protokoll des Docker-Dienstes.
const RUN_ONLY = ['ops', 'backup-open'];
const NETWORKS = ['public', 'edge', 'database', 'backup', 'probe', 'backup-egress', 'migrate'];

// Eingebundene Konfigurationsdatei aus dem Repo, nur lesend (Pfad erkennbar erfunden).
const configFile = (path, target) => ({
  type: 'bind',
  source: `/opt/fluvo-check/${path}`,
  target,
  read_only: true,
  bind: {},
});
const named = (source, target) => ({ type: 'volume', source, target, volume: {} });

function hardened(user, extra) {
  return {
    command: null,
    entrypoint: null,
    user,
    cap_drop: ['ALL'],
    security_opt: ['no-new-privileges:true'],
    read_only: true,
    tmpfs: ['/tmp'],
    mem_limit: '536870912',
    restart: 'unless-stopped',
    ...extra,
  };
}

const network = (subnets, extra = {}) => ({
  ipam: { config: subnets.map((subnet) => ({ subnet })) },
  ...extra,
});

// Form wie `docker compose --profile ops config --format json` (Geheimnisse aus env_file landen dort in
// `environment`, mit leeren Platzhaltern).
function goodCompose() {
  return {
    name: 'fluvo',
    networks: {
      public: network(['10.157.0.0/24', 'fd57:157::/64'], {
        name: 'fluvo_public',
        enable_ipv6: true,
      }),
      edge: {
        name: 'fluvo_edge',
        ipam: {
          config: [{ subnet: '10.157.1.0/24', ip_range: '10.157.1.128/25', gateway: '10.157.1.1' }],
        },
      },
      database: network(['10.157.2.0/24'], { name: 'fluvo_database', internal: true }),
      backup: network(['10.157.3.0/24'], { name: 'fluvo_backup', internal: true }),
      probe: network(['10.157.4.0/24'], { name: 'fluvo_probe', internal: true }),
      'backup-egress': network(['10.157.5.0/24'], { name: 'fluvo_backup-egress' }),
      migrate: network(['10.157.6.0/24'], { name: 'fluvo_migrate', internal: true }),
    },
    services: {
      proxy: hardened('65532:65532', {
        image: TRAEFIK,
        environment: {
          FLOVU_HSTS_SECONDS: '86400',
          FLOVU_PUBLIC_HTTPS_PORT: '443',
          FLOVU_PUBLIC_HOST: PUBLIC_HOST,
          FLOVU_OPERATOR_HOST: OPERATOR_HOST,
          FLOVU_OPERATOR_ALLOW: '0.0.0.0/0,::/0',
        },
        ports: [
          { mode: 'ingress', target: 8080, published: '80', protocol: 'tcp' },
          { mode: 'ingress', target: 8443, published: '443', protocol: 'tcp' },
        ],
        volumes: [
          configFile('deploy/server/proxy/traefik.yml', '/etc/traefik/traefik.yml'),
          configFile('deploy/proxy/dynamic', '/etc/traefik/dynamic'),
          named('acme', '/acme'),
        ],
        networks: { public: { gw_priority: 1 }, edge: { ipv4_address: '10.157.1.2' } },
      }),
      app: hardened('1000:1000', {
        image: built('fluvo-app'),
        environment: {
          FLOVU_TRANSPORT: 'proxy',
          FLOVU_TRUSTED_PROXY: '10.157.1.2',
          FLOVU_HOST: '0.0.0.0',
          FLOVU_PUBLIC_HOST: PUBLIC_HOST,
          FLOVU_PORT: '3000',
          PGHOST: 'db',
          PGPORT: '5432',
          PGDATABASE: 'fluvo',
          FLOVU_APP_USER: 'fluvo_app',
          FLOVU_APP_PASSWORD: '',
          FLOVU_OPERATOR_HOST: OPERATOR_HOST,
          FLOVU_OPERATOR_USER: 'fluvo_operator',
          FLOVU_OPERATOR_PASSWORD: '',
          FLOVU_OPERATOR_TOTP_KEY: '',
        },
        healthcheck: {
          test: [
            'CMD',
            'node',
            '-e',
            "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))",
          ],
          interval: '10s',
          timeout: '3s',
          retries: 3,
        },
        depends_on: { db: { condition: 'service_healthy', required: true } },
        networks: { edge: null, database: null },
      }),
      db: hardened('999:999', {
        image: POSTGIS,
        command: [
          'postgres',
          '-c',
          'hba_file=/etc/postgresql/pg_hba.conf',
          '-c',
          'password_encryption=scram-sha-256',
          '-c',
          'listen_addresses=*',
          '-c',
          'ssl=off',
        ],
        environment: {
          FLOVU_DB_NAME: 'fluvo',
          FLOVU_APP_USER: 'fluvo_app',
          FLOVU_MIGRATOR_USER: 'fluvo_migrator',
          FLOVU_BACKUP_USER: 'fluvo_backup',
          FLOVU_OPERATOR_USER: 'fluvo_operator',
          POSTGRES_PASSWORD: '',
          FLOVU_APP_PASSWORD: '',
          FLOVU_MIGRATOR_PASSWORD: '',
          FLOVU_BACKUP_PASSWORD: '',
          FLOVU_OPERATOR_PASSWORD: '',
        },
        tmpfs: ['/tmp', '/var/run/postgresql'],
        volumes: [
          named('pgdata', '/var/lib/postgresql/data'),
          configFile('deploy/server/postgres/pg_hba.conf', '/etc/postgresql/pg_hba.conf'),
          configFile(
            'docker/postgres/init/20-fluvo-roles.sh',
            '/docker-entrypoint-initdb.d/20-fluvo-roles.sh',
          ),
          configFile(
            'docker/postgres/init/30-fluvo-backup-role.sh',
            '/docker-entrypoint-initdb.d/30-fluvo-backup-role.sh',
          ),
          configFile(
            'docker/postgres/init/40-fluvo-operator-role.sh',
            '/docker-entrypoint-initdb.d/40-fluvo-operator-role.sh',
          ),
        ],
        healthcheck: {
          test: ['CMD-SHELL', 'pg_isready -U postgres -d fluvo'],
          interval: '5s',
          timeout: '3s',
          retries: 20,
        },
        networks: { database: null, backup: null, migrate: null },
      }),
      backup: hardened('1000:1000', {
        image: built('fluvo-backup'),
        command: ['serve'],
        environment: {
          FLOVU_BACKUP_DB_HOST: 'db',
          FLOVU_BACKUP_DB_NAME: 'fluvo',
          FLOVU_BACKUP_DB_USER: 'fluvo_backup',
          FLOVU_BACKUP_DB_PASSWORD: '',
          FLOVU_BACKUP_PROBE_HOST: 'backup-probe',
          FLOVU_BACKUP_PROBE_PASSWORD: '',
          FLOVU_BACKUP_AGE_RECIPIENT: '',
          FLOVU_BACKUP_STORAGE: 's3',
        },
        volumes: [named('backup-spool', '/var/lib/fluvo-backup')],
        networks: { backup: null, probe: null, 'backup-egress': null },
      }),
      'backup-open': hardened('999:999', {
        image: built('fluvo-backup'),
        profiles: ['ops'],
        environment: { FLOVU_BACKUP_DIR: '/backups' },
        volumes: [{ ...named('backup-spool', '/backups'), read_only: true }],
        // Seine Ausgabe ist der geöffnete Abzug bzw. die geöffnete Löschliste: kein Protokoll, kein Netz.
        logging: { driver: 'none' },
        network_mode: 'none',
      }),
      'backup-probe': hardened('999:999', {
        image: POSTGIS,
        environment: {
          POSTGRES_PASSWORD: '',
          FLOVU_APP_PASSWORD: '',
          FLOVU_MIGRATOR_PASSWORD: '',
          FLOVU_OPERATOR_LOGIN: 'off',
        },
        tmpfs: ['/tmp', '/var/run/postgresql', '/var/lib/postgresql/data:size=1g'],
        healthcheck: {
          test: ['CMD-SHELL', 'pg_isready -U postgres'],
          interval: '5s',
          timeout: '3s',
          retries: 20,
        },
        networks: { probe: null },
      }),
      ops: hardened('1000:1000', {
        image: built('fluvo-ops'),
        profiles: ['ops'],
        environment: {
          FLOVU_OPS_CONTEXT: 'server-container',
          PGHOST: 'db',
          PGPORT: '5432',
          PGDATABASE: 'fluvo',
          FLOVU_MIGRATOR_USER: 'fluvo_migrator',
          FLOVU_MIGRATOR_PASSWORD: '',
        },
        // Seine Ausgabe kann Einladungs-Links und Drucker-Schlüssel tragen; sie geht nie ins Protokoll.
        logging: { driver: 'none' },
        networks: { migrate: null },
      }),
    },
    volumes: {
      acme: { name: 'fluvo_acme' },
      pgdata: { name: 'fluvo_pgdata' },
      'backup-spool': { name: 'fluvo_backup-spool' },
    },
  };
}

// Was nur per `run --rm` läuft, hat keine Neustart-Regel.
function fixture() {
  const config = goodCompose();
  for (const service of RUN_ONLY) delete config.services[service].restart;
  return config;
}

function changed(mutate) {
  const config = fixture();
  mutate(config);
  return composeFindings(config, PINS);
}

describe('Netzplan der Server-Aufstellung', () => {
  it('hält feste Subnetze, interne Netze, IPv6 nur außen und die Mitglieder je Netz fest', () => {
    expect(SERVER_NETWORKS).toEqual({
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
      migrate: {
        subnet: '10.157.6.0/24',
        ipv6: false,
        internal: true,
        members: ['db', 'ops'],
      },
    });
    expect(PROXY_EDGE_ADDRESS).toBe('10.157.1.2');
  });

  it('liest die IPv4-Subnetze je Netz aus der Compose-Ausgabe', () => {
    expect(subnetsFromCompose(fixture())).toEqual({
      public: '10.157.0.0/24',
      edge: '10.157.1.0/24',
      database: '10.157.2.0/24',
      backup: '10.157.3.0/24',
      probe: '10.157.4.0/24',
      'backup-egress': '10.157.5.0/24',
      migrate: '10.157.6.0/24',
    });
  });
});

describe('Image-Pins', () => {
  it('liest das PostGIS-Image mit Tag und Digest aus dem Dockerfile, gleich wie die lokale Datenbank', () => {
    const image = postgisImageFromDockerfile(read('Dockerfile'));
    expect(image).toMatch(/^postgis\/postgis:[\w.-]+@sha256:[0-9a-f]{64}$/);
    expect(read('docker-compose.yml')).toContain(`image: ${image}`);
  });

  it('nimmt kein PostGIS-Image ohne Digest an', () => {
    expect(postgisImageFromDockerfile('FROM postgis/postgis:99-9.9 AS backup\n')).toBeUndefined();
    expect(postgisImageFromDockerfile('FROM scratch\n')).toBeUndefined();
    const other = `FROM node:99.9.9@sha256:${'d'.repeat(64)} AS backup\n`;
    expect(postgisImageFromDockerfile(other)).toBeUndefined();
  });

  // Die Fassung steht nur in compose.yml; dagegen prüfen hieße sie an zweiter Stelle führen.
  it.each([
    ['ohne Digest', 'traefik:v99.9.9'],
    ['mit gleitendem Tag', `traefik:v99@sha256:${'e'.repeat(64)}`],
    ['ohne Tag', `traefik@sha256:${'e'.repeat(64)}`],
    ['aus fremder Quelle', `beispiel.test/traefik:v99.9.9@sha256:${'e'.repeat(64)}`],
    ['eines anderen Programms', `nginx:v99.9.9@sha256:${'e'.repeat(64)}`],
  ])('meldet einen Türsteher %s', (_, image) => {
    expectOnly(
      changed((c) => (c.services.proxy.image = image)),
      NAME.proxy,
      'image',
    );
  });

  it.each(['db', 'backup-probe'])('meldet %s mit anderem Image als dem PostGIS-Pin', (service) => {
    expectOnly(
      changed(
        (c) => (c.services[service].image = `postgis/postgis:99-9.9@sha256:${'c'.repeat(64)}`),
      ),
      NAME[service],
      'image',
    );
    expectOnly(
      changed((c) => (c.services[service].image = 'postgis/postgis:99-9.9')),
      NAME[service],
      'image',
    );
  });

  it.each(['app', 'backup', 'backup-open', 'ops'])('meldet %s mit Image ohne Digest', (service) => {
    expectOnly(
      changed((c) => (c.services[service].image = `registry.fluvo.test/fluvo-${service}:latest`)),
      NAME[service],
      'image',
    );
  });
});

describe('composeFindings: Dienste', () => {
  it('gute Aufstellung ergibt keinen Befund', () => {
    expect(composeFindings(fixture(), PINS)).toEqual([]);
  });

  it.each(SERVICES)('meldet den fehlenden Dienst %s', (service) => {
    const findings = changed((c) => delete c.services[service]);
    expect(findings).toEqual(expect.arrayContaining([naming(NAME[service])]));
  });

  it('meldet einen unbekannten Dienst', () => {
    const findings = changed((c) => {
      c.services.debug = { ...structuredClone(c.services.app), networks: { database: null } };
      delete c.services.debug.healthcheck;
      delete c.services.debug.depends_on;
    });
    expectOnly(findings, '\\bdebug\\b');
  });

  it('meldet ops ohne Profil (liefe sonst bei jedem `up` mit)', () => {
    expectOnly(
      changed((c) => delete c.services.ops.profiles),
      NAME.ops,
      'profil',
    );
  });
});

describe('composeFindings: Ports', () => {
  it.each(SERVICES.filter((service) => service !== 'proxy'))(
    'meldet veröffentlichte Ports an %s',
    (service) => {
      expectOnly(
        changed(
          (c) =>
            (c.services[service].ports = [
              { mode: 'ingress', target: 5432, published: '5432', protocol: 'tcp' },
            ]),
        ),
        NAME[service],
        'port',
      );
    },
  );

  it('meldet einen zusätzlichen Port am Türsteher', () => {
    expectOnly(
      changed((c) =>
        c.services.proxy.ports.push({
          mode: 'ingress',
          target: 8082,
          published: '8082',
          protocol: 'tcp',
        }),
      ),
      NAME.proxy,
      'port',
    );
  });
});

describe('composeFindings: Netze', () => {
  it('meldet den Türsteher im Netz database', () => {
    expectOnly(
      changed((c) => (c.services.proxy.networks.database = null)),
      NAME.proxy,
      NAME.database,
    );
  });

  it.each([
    ['app', 'backup'],
    ['app', 'backup-egress'],
    ['db', 'edge'],
    ['backup', 'database'],
    ['ops', 'edge'],
    // Der Migrator meldet sich nur aus seinem eigenen Netz an, nie aus dem des Programms.
    ['ops', 'database'],
    ['app', 'migrate'],
    ['backup', 'migrate'],
    ['backup-probe', 'backup'],
    ['backup-probe', 'backup-egress'],
  ])('meldet %s im fremden Netz %s', (service, net) => {
    expectOnly(
      changed((c) => (c.services[service].networks[net] = null)),
      NAME[service],
      NAME[net],
    );
  });

  it.each([
    ['proxy', 'public'],
    ['app', 'edge'],
    ['app', 'database'],
    ['db', 'database'],
    ['db', 'backup'],
    ['backup', 'probe'],
    ['backup', 'backup-egress'],
    ['backup-probe', 'probe'],
    ['ops', 'migrate'],
    ['db', 'migrate'],
  ])('meldet %s ohne das Netz %s', (service, net) => {
    const findings = changed((c) => delete c.services[service].networks[net]);
    expect(findings).toEqual(expect.arrayContaining([naming(NAME[service], NAME[net])]));
  });

  it('meldet ein Netz, das nicht im Netzplan steht', () => {
    const findings = changed((c) => {
      c.networks.default = { name: 'fluvo_default' };
      c.services.app.networks.default = null;
    });
    expectOnly(findings, '\\bdefault\\b');
  });

  it.each(NETWORKS.filter((net) => net !== 'edge'))(
    'meldet das Netz %s ohne festes Subnetz',
    (net) => {
      expectOnly(
        changed((c) => delete c.networks[net].ipam),
        NAME[net],
        'subnet',
      );
    },
  );

  // Ohne Subnetz lässt sich auch die feste Adresse des Türstehers nicht mehr einordnen.
  it('meldet das Netz edge ohne festes Subnetz', () => {
    const findings = changed((c) => delete c.networks.edge.ipam);
    expect(findings).toEqual(expect.arrayContaining([naming(NAME.edge, 'subnet')]));
  });

  it.each([
    ['public', '10.158.0.0/24'],
    ['database', '10.158.2.0/24'],
    ['backup', '10.158.3.0/24'],
    ['probe', '10.158.4.0/24'],
    ['backup-egress', '10.158.5.0/24'],
    ['migrate', '10.158.6.0/24'],
  ])('meldet das Netz %s mit abweichendem Subnetz', (net, subnet) => {
    expectOnly(
      changed((c) => (c.networks[net].ipam.config[0].subnet = subnet)),
      NAME[net],
      'subnet',
    );
  });

  it('meldet das Netz edge mit abweichendem Subnetz', () => {
    const findings = changed((c) => (c.networks.edge.ipam.config[0].subnet = '10.158.1.0/24'));
    expect(findings).toEqual(expect.arrayContaining([naming(NAME.edge, 'subnet')]));
  });

  it.each(['edge', 'database', 'backup', 'probe', 'backup-egress', 'migrate'])(
    'meldet IPv6 im Netz %s',
    (net) => {
      expectOnly(
        changed((c) => (c.networks[net].enable_ipv6 = true)),
        NAME[net],
        'ipv6',
      );
      expectOnly(
        changed((c) => {
          c.networks[net].enable_ipv6 = true;
          c.networks[net].ipam.config.push({ subnet: 'fd57:999::/64' });
        }),
        NAME[net],
        'ipv6',
      );
    },
  );

  it('meldet das Netz public ohne IPv6 oder ohne lokales IPv6-Subnetz', () => {
    expectOnly(
      changed((c) => delete c.networks.public.enable_ipv6),
      NAME.public,
      'ipv6',
    );
    expectOnly(
      changed((c) => c.networks.public.ipam.config.pop()),
      NAME.public,
      'ipv6|subnet',
    );
    expectOnly(
      changed((c) => (c.networks.public.ipam.config[1].subnet = '2001:db8:157::/64')),
      NAME.public,
      'ipv6|subnet',
    );
  });

  it.each(['database', 'backup', 'probe', 'migrate'])(
    'meldet das Netz %s, wenn es nicht intern ist',
    (net) => {
      expectOnly(
        changed((c) => (c.networks[net].internal = false)),
        NAME[net],
        'intern',
      );
      expectOnly(
        changed((c) => delete c.networks[net].internal),
        NAME[net],
        'intern',
      );
    },
  );

  it.each(['public', 'edge', 'backup-egress'])(
    'meldet das Netz %s, wenn es intern ist (Ausgang nötig)',
    (net) => {
      expectOnly(
        changed((c) => (c.networks[net].internal = true)),
        NAME[net],
        'intern',
      );
    },
  );

  it('meldet den Türsteher ohne feste Adresse im Netz edge', () => {
    const findings = changed((c) => (c.services.proxy.networks.edge = null));
    expect(findings).toEqual(expect.arrayContaining([naming(NAME.proxy, NAME.edge)]));
  });

  // Docker startet nach einem Neustart des Dienstes alle Container gleichzeitig. Liegt die feste Adresse im
  // Bereich, aus dem Docker frei vergibt, kann das Programm sie zuerst bekommen; der Türsteher startet dann
  // nicht und wird auch nicht erneut versucht.
  it('meldet die feste Adresse des Türstehers ohne eigenen Bereich für frei vergebene Adressen', () => {
    expectOnly(
      changed((c) => delete c.networks.edge.ipam.config[0].ip_range),
      NAME.edge,
      'ip_range',
    );
  });

  it('meldet die feste Adresse des Türstehers innerhalb des frei vergebenen Bereichs', () => {
    expectOnly(
      changed((c) => (c.networks.edge.ipam.config[0].ip_range = '10.157.1.0/25')),
      NAME.edge,
      'ip_range',
    );
    expectOnly(
      changed((c) => (c.networks.edge.ipam.config[0].ip_range = '10.157.1.2/32')),
      NAME.edge,
      'ip_range',
    );
  });

  it('meldet einen frei vergebenen Bereich außerhalb des Subnetzes', () => {
    expectOnly(
      changed((c) => (c.networks.edge.ipam.config[0].ip_range = '10.157.9.128/25')),
      NAME.edge,
      'ip_range',
    );
  });

  it('nimmt eine feste Adresse am Rand des frei vergebenen Bereichs genau', () => {
    expect(changed((c) => (c.networks.edge.ipam.config[0].ip_range = '10.157.1.4/30'))).toEqual([]);
    expectOnly(
      changed((c) => (c.networks.edge.ipam.config[0].ip_range = '10.157.1.0/30')),
      NAME.edge,
      'ip_range',
    );
  });

  it('meldet den Türsteher ohne Gateway-Vorrang im Netz public', () => {
    expectOnly(
      changed((c) => (c.services.proxy.networks.public = null)),
      NAME.proxy,
      'gw_priority|gateway',
    );
  });
});

describe('composeFindings: Programm hinter dem Türsteher', () => {
  it('meldet das Programm ohne Betriebsart proxy', () => {
    expectOnly(
      changed((c) => delete c.services.app.environment.FLOVU_TRANSPORT),
      NAME.app,
      'FLOVU_TRANSPORT',
    );
    expectOnly(
      changed((c) => (c.services.app.environment.FLOVU_TRANSPORT = 'direct')),
      NAME.app,
      'FLOVU_TRANSPORT',
    );
  });

  it('meldet einen vertrauten Absender, der nicht die Adresse des Türstehers ist', () => {
    expectOnly(
      changed((c) => (c.services.app.environment.FLOVU_TRUSTED_PROXY = '10.157.1.3')),
      'FLOVU_TRUSTED_PROXY',
    );
    expectOnly(
      changed((c) => delete c.services.app.environment.FLOVU_TRUSTED_PROXY),
      'FLOVU_TRUSTED_PROXY',
    );
  });

  it('vergleicht den vertrauten Absender mit der tatsächlichen Adresse des Türstehers', () => {
    const moved = changed((c) => (c.services.proxy.networks.edge.ipv4_address = '10.157.1.5'));
    expect(moved).toEqual(expect.arrayContaining([naming('FLOVU_TRUSTED_PROXY')]));

    const both = changed((c) => {
      c.services.proxy.networks.edge.ipv4_address = '10.157.1.5';
      c.services.app.environment.FLOVU_TRUSTED_PROXY = '10.157.1.5';
    });
    expect(both.length).toBeGreaterThan(0);
    expect(both.filter((finding) => finding.includes('FLOVU_TRUSTED_PROXY'))).toEqual([]);
  });

  it('meldet das Programm, das nicht auf allen Adressen im Container lauscht', () => {
    expectOnly(
      changed((c) => delete c.services.app.environment.FLOVU_HOST),
      NAME.app,
      'FLOVU_HOST',
    );
  });

  it('meldet das Programm mit anderem Datenbank-Rechner als db', () => {
    expectOnly(
      changed((c) => (c.services.app.environment.PGHOST = 'localhost')),
      NAME.app,
      'PGHOST',
    );
  });

  it.each([
    'FLOVU_MIGRATOR_USER',
    'FLOVU_MIGRATOR_PASSWORD',
    'POSTGRES_PASSWORD',
    'FLOVU_BACKUP_PASSWORD',
    'FLOVU_BACKUP_DB_PASSWORD',
    'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
    'FLOVU_OPERATOR_KEY',
  ])('meldet %s in der Umgebung des Programms', (name) => {
    expectOnly(
      changed((c) => (c.services.app.environment[name] = '')),
      NAME.app,
      name,
    );
  });

  // Die Sicherung meldet sich nur als fluvo_backup an; ein Betreiber-Zugang in ihrer Umgebung wäre ein zweiter Weg.
  it.each(['FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD', 'FLOVU_OPERATOR_TOTP_KEY'])(
    'meldet %s in der Umgebung der Sicherung',
    (name) => {
      expectOnly(
        changed((c) => (c.services.backup.environment[name] = '')),
        NAME.backup,
        name,
      );
    },
  );

  // Der Betreiber-Container arbeitet als fluvo_migrator; der Betreiber-Zugang wäre dort ein zweiter Weg. Die
  // Konto-Befehle laufen im Programm-Container, nie hier (ADR 0071 Punkt 7).
  it.each(['FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD', 'FLOVU_OPERATOR_TOTP_KEY'])(
    'meldet %s in der Umgebung des Betreiber-Containers',
    (name) => {
      expectOnly(
        changed((c) => (c.services.ops.environment[name] = '')),
        NAME.ops,
        name,
      );
    },
  );

  // In der Probe meldet sich niemand als fluvo_operator an (FLOVU_OPERATOR_LOGIN=off); ein Passwort hat dort
  // nichts zu suchen.
  it('meldet FLOVU_OPERATOR_PASSWORD in der Umgebung der Probe', () => {
    expectOnly(
      changed((c) => (c.services['backup-probe'].environment.FLOVU_OPERATOR_PASSWORD = '')),
      NAME['backup-probe'],
      'FLOVU_OPERATOR_PASSWORD',
    );
  });

  // Der Schlüssel des zweiten Faktors liegt nur beim Programm; beim Türsteher fängt ihn das Muster `_KEY$`.
  it.each(['backup-probe', 'db', 'proxy'])(
    'meldet FLOVU_OPERATOR_TOTP_KEY in der Umgebung von %s',
    (service) => {
      expectOnly(
        changed((c) => (c.services[service].environment.FLOVU_OPERATOR_TOTP_KEY = '')),
        NAME[service],
        'FLOVU_OPERATOR_TOTP_KEY',
      );
    },
  );

  it('nennt den Wert des Schlüssels nie im Befund', () => {
    const findings = changed(
      (c) => (c.services.ops.environment.FLOVU_OPERATOR_TOTP_KEY = 'erfunden-schluessel-77'),
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.join('\n')).not.toContain('erfunden-schluessel-77');
  });

  it.each(['postgres', 'fluvo_migrator', 'fluvo_backup'])(
    'meldet das Programm mit der Rolle %s statt fluvo_app',
    (role) => {
      expectOnly(
        changed((c) => (c.services.app.environment.FLOVU_APP_USER = role)),
        NAME.app,
        'FLOVU_APP_USER',
      );
    },
  );

  it('nennt im Befund nie den Wert einer Umgebungsvariablen', () => {
    const findings = changed(
      (c) => (c.services.app.environment.FLOVU_OPERATOR_KEY = 'erfunden-betreiber-123'),
    );
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.join('\n')).not.toContain('erfunden-betreiber-123');
  });

  it('meldet einen Healthcheck des Programms, der nicht /api/health über Node abfragt', () => {
    expectOnly(
      changed((c) => delete c.services.app.healthcheck),
      NAME.app,
      'healthcheck',
    );
    expectOnly(
      changed(
        (c) =>
          (c.services.app.healthcheck.test = [
            'CMD',
            'node',
            '-e',
            "fetch('http://127.0.0.1:3000/health')",
          ]),
      ),
      NAME.app,
      'healthcheck',
    );
    expectOnly(
      changed(
        (c) =>
          (c.services.app.healthcheck.test = [
            'CMD',
            'curl',
            '-f',
            'http://127.0.0.1:3000/api/health',
          ]),
      ),
      NAME.app,
      'healthcheck',
    );
  });

  it('meldet das Programm, das nicht auf die gesunde Datenbank wartet', () => {
    expectOnly(
      changed((c) => delete c.services.app.depends_on),
      NAME.app,
      'depends_on',
    );
    expectOnly(
      changed((c) => (c.services.app.depends_on.db.condition = 'service_started')),
      NAME.app,
      'depends_on',
    );
  });
});

// Test- und Produktions-Adresse liegen unter derselben Domain: Türsteher und Programm binden sich beide an
// den einen Rechnernamen aus der Server-Umgebung.
describe('composeFindings: Rechnername', () => {
  it.each(['proxy', 'app'])('meldet %s ohne FLOVU_PUBLIC_HOST', (service) => {
    expectOnly(
      changed((c) => delete c.services[service].environment.FLOVU_PUBLIC_HOST),
      NAME[service],
      'FLOVU_PUBLIC_HOST',
    );
    expectOnly(
      changed((c) => (c.services[service].environment.FLOVU_PUBLIC_HOST = '')),
      NAME[service],
      'FLOVU_PUBLIC_HOST',
    );
  });

  it('meldet verschiedene Rechnernamen an Türsteher und Programm, ohne sie zu nennen', () => {
    const findings = changed(
      (c) => (c.services.app.environment.FLOVU_PUBLIC_HOST = 'app.flovu.test'),
    );
    expectOnly(findings, 'FLOVU_PUBLIC_HOST');
    expect(findings.join('\n')).not.toContain('app.flovu.test');
    expect(findings.join('\n')).not.toContain(PUBLIC_HOST);
  });
});

// Der Betreiber-Bereich hat einen eigenen Rechnernamen (ADR 0071 Punkt 1). Türsteher und Programm kennen ihn beide
// aus der Server-Umgebung; das Programm hat dazu den Zugang der Betreiber-Rolle und den Schlüssel des zweiten Faktors.
describe('composeFindings: Betreiber-Bereich', () => {
  it('lässt dem Programm den Betreiber-Zugang und den Schlüssel des zweiten Faktors', () => {
    expect(composeFindings(fixture(), PINS)).toEqual([]);
  });

  it.each(['proxy', 'app'])('meldet %s ohne FLOVU_OPERATOR_HOST', (service) => {
    expectOnly(
      changed((c) => delete c.services[service].environment.FLOVU_OPERATOR_HOST),
      NAME[service],
      'FLOVU_OPERATOR_HOST',
    );
    expectOnly(
      changed((c) => (c.services[service].environment.FLOVU_OPERATOR_HOST = '')),
      NAME[service],
      'FLOVU_OPERATOR_HOST',
    );
  });

  it('meldet verschiedene Betreiber-Namen an Türsteher und Programm, ohne sie zu nennen', () => {
    const findings = changed(
      (c) => (c.services.app.environment.FLOVU_OPERATOR_HOST = 'anders.flovu.test'),
    );
    expectOnly(findings, 'FLOVU_OPERATOR_HOST');
    expect(findings.join('\n')).not.toContain('anders.flovu.test');
    expect(findings.join('\n')).not.toContain(OPERATOR_HOST);
  });

  it('meldet einen Betreiber-Namen gleich dem Namen der Restaurants, auch in anderer Schreibweise', () => {
    const findings = changed((c) => {
      c.services.proxy.environment.FLOVU_OPERATOR_HOST = PUBLIC_HOST.toUpperCase();
      c.services.app.environment.FLOVU_OPERATOR_HOST = PUBLIC_HOST.toUpperCase();
    });
    expectOnly(findings, 'FLOVU_OPERATOR_HOST', 'FLOVU_PUBLIC_HOST');
    expect(findings.join('\n')).not.toContain(PUBLIC_HOST);
  });

  it.each([
    ['ohne Rolle', (env) => delete env.FLOVU_OPERATOR_USER],
    ['mit fremder Rolle', (env) => (env.FLOVU_OPERATOR_USER = 'fluvo_app')],
  ])('meldet das Programm %s für den Betreiber-Zugang', (_label, mutate) => {
    expectOnly(
      changed((c) => mutate(c.services.app.environment)),
      NAME.app,
      'FLOVU_OPERATOR_USER',
    );
  });

  it.each(['FLOVU_OPERATOR_PASSWORD', 'FLOVU_OPERATOR_TOTP_KEY'])(
    'meldet das Programm ohne %s aus app.env',
    (name) => {
      expectOnly(
        changed((c) => delete c.services.app.environment[name]),
        NAME.app,
        name,
      );
    },
  );
});

// Erlaubnisliste des Betreiber-Namens (ADR 0071 Nachtrag 2026-12-11): Der Türsteher bekommt sie als Liste von
// CIDR-Einträgen, nur aus den Zeichen, mit denen die YAML-Datei nicht brechen kann. Befunde nennen nie den Wert.
describe('composeFindings: Erlaubnisliste des Betreiber-Namens', () => {
  it.each([
    ['eine IPv4-Adresse', '192.0.2.10/32'],
    ['IPv4 und ein IPv6-Netz', '192.0.2.10/32,2001:db8:1:2::/64'],
    ['ein volles IPv6-Netz in Großbuchstaben', '2001:DB8:0:0:0:0:0:0/32'],
    // Aufgelöst steht hier die Vorgabe aus compose.yml für eine fehlende Zeile; das Mindest-Präfix gilt nur für server.env.
    ['die Vorgabe für eine fehlende Zeile', '0.0.0.0/0,::/0'],
  ])('nimmt %s an', (_label, value) => {
    expect(changed((c) => (c.services.proxy.environment.FLOVU_OPERATOR_ALLOW = value))).toEqual([]);
  });

  it('meldet den Türsteher ohne FLOVU_OPERATOR_ALLOW', () => {
    expectOnly(
      changed((c) => delete c.services.proxy.environment.FLOVU_OPERATOR_ALLOW),
      NAME.proxy,
      'FLOVU_OPERATOR_ALLOW',
    );
  });

  it.each([
    ['leer', ''],
    ['ohne Präfix', '192.0.2.10'],
    ['mit Präfix über 32', '192.0.2.10/33'],
    ['mit IPv6-Präfix über 128', '2001:db8::/129'],
    ['mit Oktett über 255', '192.0.2.300/32'],
    ['mit Leerzeichen', '192.0.2.10/32, 198.51.100.0/24'],
    ['mit leerem Eintrag', '192.0.2.10/32,,198.51.100.0/24'],
    ['mit Anführungszeichen', "192.0.2.10/32'"],
    ['mit Zeilenumbruch', '192.0.2.10/32\n- x'],
    ['mit zweimal ::', '2001:db8::1::/64'],
  ])('meldet einen Wert %s, ohne ihn zu nennen', (_label, value) => {
    const findings = changed((c) => (c.services.proxy.environment.FLOVU_OPERATOR_ALLOW = value));
    expectOnly(findings, NAME.proxy, 'FLOVU_OPERATOR_ALLOW');
    if (value !== '') expect(findings.join('\n')).not.toContain(value);
  });

  it('meldet FLOVU_OPERATOR_ALLOW in der Umgebung des Programms', () => {
    expectOnly(
      changed((c) => (c.services.app.environment.FLOVU_OPERATOR_ALLOW = '0.0.0.0/0,::/0')),
      NAME.app,
      'FLOVU_OPERATOR_ALLOW',
    );
  });
});

describe('composeFindings: Datenbank, Betreiber, Probe', () => {
  it('meldet die Datenbank ohne eigene pg_hba-Datei', () => {
    expectOnly(
      changed(
        (c) =>
          (c.services.db.command = c.services.db.command.filter(
            (arg, i, all) => !arg.startsWith('hba_file=') && !all[i + 1]?.startsWith('hba_file='),
          )),
      ),
      NAME.db,
      'hba_file',
    );
  });

  it('meldet eine pg_hba-Datei, die nicht eingebunden ist', () => {
    expectOnly(
      changed(
        (c) =>
          (c.services.db.volumes = c.services.db.volumes.filter(
            (volume) => volume.target !== '/etc/postgresql/pg_hba.conf',
          )),
      ),
      NAME.db,
      'hba',
    );
  });

  it('meldet die Datenbank ohne scram-sha-256 als Passwort-Verfahren', () => {
    expectOnly(
      changed(
        (c) =>
          (c.services.db.command = c.services.db.command.map((arg) =>
            arg === 'password_encryption=scram-sha-256' ? 'password_encryption=md5' : arg,
          )),
      ),
      NAME.db,
      'password_encryption',
    );
  });

  it('meldet die Datenbank, die nicht im Datenbank-Netz lauscht', () => {
    expectOnly(
      changed(
        (c) =>
          (c.services.db.command = c.services.db.command.map((arg) =>
            arg === 'listen_addresses=*' ? "listen_addresses=''" : arg,
          )),
      ),
      NAME.db,
      'listen_addresses',
    );
  });

  // 40: Ohne die Betreiber-Rolle (ADR 0069 A) scheitert die Migration, die ihr Rechte und Policies vergibt.
  it.each(['20-fluvo-roles.sh', '30-fluvo-backup-role.sh', '40-fluvo-operator-role.sh'])(
    'meldet die Datenbank ohne das Rollen-Skript %s',
    (script) => {
      expectOnly(
        changed(
          (c) =>
            (c.services.db.volumes = c.services.db.volumes.filter(
              (volume) => !volume.target.endsWith(script),
            )),
        ),
        NAME.db,
        script.replace('.', '\\.'),
      );
    },
  );

  it('meldet einen Healthcheck der Datenbank, der nicht über den Socket fragt', () => {
    expectOnly(
      changed((c) => delete c.services.db.healthcheck),
      NAME.db,
      'healthcheck',
    );
    expectOnly(
      changed(
        (c) =>
          (c.services.db.healthcheck.test = ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U postgres']),
      ),
      NAME.db,
      'healthcheck',
    );
  });

  it('meldet den Betreiber-Container ohne Server-Kontext', () => {
    expectOnly(
      changed((c) => delete c.services.ops.environment.FLOVU_OPS_CONTEXT),
      NAME.ops,
      'FLOVU_OPS_CONTEXT',
    );
    expectOnly(
      changed((c) => (c.services.ops.environment.FLOVU_OPS_CONTEXT = 'local')),
      NAME.ops,
      'FLOVU_OPS_CONTEXT',
    );
  });

  it('meldet den Betreiber-Container mit anderem Datenbank-Rechner als db', () => {
    expectOnly(
      changed((c) => (c.services.ops.environment.PGHOST = '10.157.2.10')),
      NAME.ops,
      'PGHOST',
    );
  });

  // In der Probe meldet sich niemand als fluvo_operator an: Skript 40 legt die Rolle dort ohne Anmeldung und ohne
  // Passwort an. Ohne den Schalter bräche die Einrichtung der Probe ab (Passwort fehlt).
  it.each([
    ['ohne Schalter', (env) => delete env.FLOVU_OPERATOR_LOGIN],
    ['mit Anmeldung', (env) => (env.FLOVU_OPERATOR_LOGIN = 'on')],
  ])('meldet eine Proben-Instanz %s für die Betreiber-Rolle', (_label, mutate) => {
    expectOnly(
      changed((c) => mutate(c.services['backup-probe'].environment)),
      NAME['backup-probe'],
      'FLOVU_OPERATOR_LOGIN',
    );
  });

  // In der Datenbank muss sich die Betreiber-Rolle anmelden können; der Schalter gehört nur in die Probe.
  it('meldet den Schalter ohne Anmeldung der Betreiber-Rolle in der Umgebung der Datenbank', () => {
    expectOnly(
      changed((c) => (c.services.db.environment.FLOVU_OPERATOR_LOGIN = 'off')),
      NAME.db,
      'FLOVU_OPERATOR_LOGIN',
    );
  });

  it('meldet eine Proben-Instanz, deren Daten nicht nur im Arbeitsspeicher liegen', () => {
    expectOnly(
      changed(
        (c) =>
          (c.services['backup-probe'].volumes = [named('probe-data', '/var/lib/postgresql/data')]),
      ),
      NAME['backup-probe'],
      'volume|arbeitsspeicher|tmpfs',
    );
  });
});

describe('composeFindings: Härtung jedes Dienstes', () => {
  const each = (cases) => SERVICES.flatMap((service) => cases.map((rest) => [service, ...rest]));

  it.each(
    each([
      ['ohne user', (s) => delete s.user, 'user'],
      ['als root', (s) => (s.user = 'root'), 'user|root'],
      ['als 0', (s) => (s.user = '0'), 'user|root'],
      ['als 0:0', (s) => (s.user = '0:0'), 'user|root'],
      ['als root:root', (s) => (s.user = 'root:root'), 'user|root'],
      ['ohne cap_drop', (s) => delete s.cap_drop, 'cap_drop'],
      ['mit cap_drop ohne ALL', (s) => (s.cap_drop = ['NET_RAW']), 'cap_drop'],
      ['mit cap_add', (s) => (s.cap_add = ['NET_BIND_SERVICE']), 'cap_add'],
      ['ohne security_opt', (s) => delete s.security_opt, 'no-new-privileges'],
      [
        'mit no-new-privileges:false',
        (s) => (s.security_opt = ['no-new-privileges:false']),
        'no-new-privileges',
      ],
      ['ohne read_only', (s) => delete s.read_only, 'read_only'],
      ['mit read_only: false', (s) => (s.read_only = false), 'read_only'],
      ['ohne mem_limit', (s) => delete s.mem_limit, 'mem_limit'],
      ['privileged', (s) => (s.privileged = true), 'privileged'],
      ['mit network_mode', (s) => (s.network_mode = 'host'), 'network_mode'],
      ['mit pid: host', (s) => (s.pid = 'host'), 'pid'],
      ['mit ipc: host', (s) => (s.ipc = 'host'), 'ipc'],
      [
        'mit Docker-Socket',
        (s) =>
          (s.volumes = [
            ...(s.volumes ?? []),
            {
              type: 'bind',
              source: '/var/run/docker.sock',
              target: '/var/run/docker.sock',
              read_only: true,
              bind: {},
            },
          ]),
        'docker[.-]sock',
      ],
      [
        'mit beschreibbarem Bind-Mount',
        (s) =>
          (s.volumes = [
            ...(s.volumes ?? []),
            { type: 'bind', source: '/opt/fluvo-check/data', target: '/data', bind: {} },
          ]),
        'bind|mount|volume',
      ],
      [
        'mit Bind-Mount außerhalb der Konfiguration',
        (s) =>
          (s.volumes = [
            ...(s.volumes ?? []),
            { type: 'bind', source: '/etc', target: '/host-etc', read_only: true, bind: {} },
          ]),
        'bind|mount|volume',
      ],
      ['mit logging-Eintrag', (s) => (s.logging = { driver: 'json-file' }), 'logging'],
    ]),
  )('meldet %s %s', (service, _label, mutate, term) => {
    expectOnly(
      changed((c) => mutate(c.services[service])),
      NAME[service],
      term,
    );
  });

  it.each(SERVICES.filter((service) => !RUN_ONLY.includes(service)))(
    'meldet %s ohne restart: unless-stopped',
    (service) => {
      expectOnly(
        changed((c) => delete c.services[service].restart),
        NAME[service],
        'restart',
      );
      expectOnly(
        changed((c) => (c.services[service].restart = 'always')),
        NAME[service],
        'restart',
      );
    },
  );

  it('meldet den Betreiber-Container mit Neustart-Regel', () => {
    expectOnly(
      changed((c) => (c.services.ops.restart = 'unless-stopped')),
      NAME.ops,
      'restart',
    );
  });
});

// Die Ausgabe des Betreiber-Containers kann Einladungs-Links und Drucker-Schlüssel tragen; sie darf nicht ins
// journald des Docker-Dienstes (ADR 0057, ADR 0064). Nur er schaltet deshalb sein Protokoll ab; alle anderen
// Dienste behalten die Einstellung des Docker-Dienstes; Ausnahme ist nur der Dienst zum Öffnen (unten).
describe('composeFindings: Protokoll des Betreiber-Containers', () => {
  it('meldet den Betreiber-Container ohne abgeschaltetes Protokoll', () => {
    expectOnly(
      changed((c) => delete c.services.ops.logging),
      NAME.ops,
      'logging',
    );
    for (const driver of ['json-file', 'journald', 'local', 'syslog']) {
      expectOnly(
        changed((c) => (c.services.ops.logging = { driver })),
        NAME.ops,
        'logging',
      );
    }
  });

  it.each(SERVICES.filter((service) => !RUN_ONLY.includes(service)))(
    'meldet %s mit eigenem logging-Eintrag, auch mit abgeschaltetem Protokoll',
    (service) => {
      expectOnly(
        changed((c) => (c.services[service].logging = { driver: 'none' })),
        NAME[service],
        'logging',
      );
    },
  );
});

// Was dieser Dienst nach stdout schreibt, ist der geöffnete Datenbankabzug oder die geöffnete Löschliste. Der
// Docker-Dienst schriebe es sonst als Klartext ins journald des Servers.
describe('composeFindings: Dienst zum Öffnen einer Sicherung', () => {
  const open = (mutate) => changed((c) => mutate(c.services['backup-open']));

  it('meldet ihn ohne abgeschaltetes Protokoll', () => {
    expectOnly(
      open((s) => delete s.logging),
      NAME['backup-open'],
      'logging',
    );
    for (const driver of ['json-file', 'journald', 'local', 'syslog']) {
      expectOnly(
        open((s) => (s.logging = { driver })),
        NAME['backup-open'],
        'logging',
      );
    }
    expectOnly(
      open((s) => (s.logging = { driver: 'none', options: { tag: 'x' } })),
      NAME['backup-open'],
      'logging',
    );
  });

  it('meldet ihn mit Netz: ohne network_mode, mit einem anderen und in einem Netz der Aufstellung', () => {
    expectOnly(
      open((s) => delete s.network_mode),
      NAME['backup-open'],
      'network_mode',
    );
    for (const mode of ['bridge', 'host', 'service:backup']) {
      expectOnly(
        open((s) => (s.network_mode = mode)),
        NAME['backup-open'],
        'network_mode',
      );
    }
    expectOnly(
      open((s) => (s.networks = { backup: null })),
      NAME['backup-open'],
      NAME.backup,
    );
  });

  it('meldet ihn ohne Profil (liefe sonst bei jedem `up` mit) und mit Neustart-Regel', () => {
    expectOnly(
      open((s) => delete s.profiles),
      NAME['backup-open'],
      'profil',
    );
    expectOnly(
      open((s) => (s.restart = 'unless-stopped')),
      NAME['backup-open'],
      'restart',
    );
  });

  it('meldet jede Einstellung außer dem Ordner: Öffnen braucht keinen Zugang', () => {
    for (const name of [
      'FLOVU_BACKUP_DB_PASSWORD',
      'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
      'FLOVU_BACKUP_AGE_RECIPIENT',
      'PGPASSWORD',
      'FLOVU_OPERATOR_TOTP_KEY',
    ]) {
      expectOnly(
        open((s) => (s.environment[name] = '')),
        NAME['backup-open'],
        name,
      );
    }
  });

  it('meldet einen beschreibbaren, einen fremden und einen fehlenden Sicherungsordner', () => {
    expectOnly(
      open((s) => delete s.volumes[0].read_only),
      NAME['backup-open'],
      'lesend',
    );
    expectOnly(
      open((s) => (s.volumes = [{ ...named('pgdata', '/backups'), read_only: true }])),
      NAME['backup-open'],
      'backup-spool',
    );
    expectOnly(
      open((s) => delete s.volumes),
      NAME['backup-open'],
      'backup-spool',
    );
  });

  it('meldet ein Einbinden an anderer Stelle: Der Befehl läse einen leeren Ordner', () => {
    expectOnly(
      open((s) => (s.volumes[0].target = '/anderswo')),
      NAME['backup-open'],
      'FLOVU_BACKUP_DIR',
    );
    expectOnly(
      open((s) => delete s.environment.FLOVU_BACKUP_DIR),
      NAME['backup-open'],
      'FLOVU_BACKUP_DIR',
    );
  });

  // Daran erkennt das Programm den Dienst des Zeitplans und lehnt dort das Öffnen ab.
  it('meldet den Dienst des Zeitplans ohne Datenbank-Adresse', () => {
    for (const host of [undefined, '']) {
      const config = changed((c) => (c.services.backup.environment.FLOVU_BACKUP_DB_HOST = host));
      expectOnly(config, NAME.backup, 'FLOVU_BACKUP_DB_HOST');
    }
  });

  it('meldet ihn mit abhängigen Diensten: Öffnen startet nichts mit', () => {
    expectOnly(
      open((s) => (s.depends_on = { db: { condition: 'service_healthy', required: true } })),
      NAME['backup-open'],
      'depends_on',
    );
  });
});

// Wer welchen Namen in seine Umgebung bekommt, prüft `check:server` an der Ausgabe von `docker compose config`; das
// braucht Docker und läuft nicht in `pnpm check`. Dieselbe Regel hier ohne Docker an der ausgelieferten compose.yml:
// die Namen unter `environment` und die der Umgebungsdatei aus `env_file`, gelesen aus deploy/server/secrets.example.
const SECRET_EXAMPLES = Object.fromEntries(
  readdirSync(join(ROOT, 'deploy', 'server', 'secrets.example'))
    .filter((file) => file.endsWith('.env'))
    .map((file) => [file, read('deploy', 'server', 'secrets.example', file)]),
);
const SHIPPED_COMPOSE = read('deploy', 'server', 'compose.yml');

// Eine Zeile unter `environment:` des Dienstes einfügen.
function withEnvironmentLine(text, service, line) {
  const pattern = new RegExp(`(^  ${service}:\\n(?:(?!^  \\S).*\\n)*?    environment:\\n)`, 'm');
  if (!pattern.test(text)) throw new Error(`kein environment-Block für ${service}`);
  return text.replace(pattern, `$1      ${line}\n`);
}

function sourceCompose(services) {
  return [
    'services:',
    ...Object.entries(services).flatMap(([name, { envFile, environment = [] }]) => [
      `  ${name}:`,
      '    <<: *hardening',
      ...(envFile === undefined
        ? []
        : [`    env_file: \${FLOVU_SECRETS_DIR:?FLOVU_SECRETS_DIR fehlt}/${envFile}`]),
      ...(environment.length === 0
        ? []
        : ['    environment:', ...environment.map((line) => `      ${line}`)]),
    ]),
    '',
  ].join('\n');
}
const ALL_SERVICES = {
  proxy: {
    environment: ['FLOVU_OPERATOR_HOST: ${FLOVU_OPERATOR_HOST:?FLOVU_OPERATOR_HOST fehlt}'],
  },
  app: { envFile: 'app.env', environment: ['FLOVU_OPERATOR_USER: fluvo_operator'] },
  db: { envFile: 'db.env' },
  backup: { envFile: 'backup.env' },
  'backup-open': { environment: ['FLOVU_BACKUP_DIR: /backups'] },
  'backup-probe': { envFile: 'backup-probe.env', environment: ["FLOVU_OPERATOR_LOGIN: 'off'"] },
  ops: { envFile: 'ops.env', environment: ['FLOVU_OPS_CONTEXT: server-container'] },
};

describe('composeSourceEnvFindings: Umgebung je Dienst ohne Docker', () => {
  it('ergibt keinen Befund für den Betreiber-Zugang nur im Programm', () => {
    expect(composeSourceEnvFindings(sourceCompose(ALL_SERVICES), SECRET_EXAMPLES)).toEqual([]);
  });

  it('meldet den Schlüssel des zweiten Faktors unter environment eines anderen Dienstes', () => {
    for (const service of ['ops', 'backup-probe', 'proxy']) {
      const services = {
        ...ALL_SERVICES,
        [service]: {
          ...ALL_SERVICES[service],
          environment: [...(ALL_SERVICES[service].environment ?? []), 'FLOVU_OPERATOR_TOTP_KEY: x'],
        },
      };
      expectOnly(
        composeSourceEnvFindings(sourceCompose(services), SECRET_EXAMPLES),
        NAME[service],
        'FLOVU_OPERATOR_TOTP_KEY',
      );
    }
  });

  it('meldet einen Dienst, der die Umgebungsdatei des Programms liest', () => {
    const services = { ...ALL_SERVICES, ops: { ...ALL_SERVICES.ops, envFile: 'app.env' } };
    const findings = composeSourceEnvFindings(sourceCompose(services), SECRET_EXAMPLES);
    expect(findings).toEqual(expect.arrayContaining([naming(NAME.ops, 'FLOVU_OPERATOR_TOTP_KEY')]));
    expect(findings).toEqual(expect.arrayContaining([naming(NAME.ops, 'FLOVU_OPERATOR_PASSWORD')]));
    expect(findings.every((finding) => new RegExp(NAME.ops).test(finding))).toBe(true);
  });

  it('meldet die Umgebungsdatei der Sicherung im Dienst zum Öffnen', () => {
    const services = {
      ...ALL_SERVICES,
      'backup-open': { ...ALL_SERVICES['backup-open'], envFile: 'backup.env' },
    };
    expectOnly(
      composeSourceEnvFindings(sourceCompose(services), SECRET_EXAMPLES),
      NAME['backup-open'],
      'FLOVU_BACKUP_',
    );
  });

  it('meldet eine Umgebungsdatei, die es unter secrets.example nicht gibt, und einen fehlenden Dienst', () => {
    const unknown = { ...ALL_SERVICES, ops: { ...ALL_SERVICES.ops, envFile: 'fremd.env' } };
    expectOnly(
      composeSourceEnvFindings(sourceCompose(unknown), SECRET_EXAMPLES),
      NAME.ops,
      'fremd\\.env',
    );
    const { ops: _dropped, ...withoutOps } = ALL_SERVICES;
    expectOnly(composeSourceEnvFindings(sourceCompose(withoutOps), SECRET_EXAMPLES), NAME.ops);
  });

  it('nennt im Befund nie einen Wert', () => {
    const services = {
      ...ALL_SERVICES,
      ops: {
        ...ALL_SERVICES.ops,
        environment: ['FLOVU_OPERATOR_TOTP_KEY: erfunden-schluessel-31'],
      },
    };
    const findings = composeSourceEnvFindings(sourceCompose(services), SECRET_EXAMPLES);
    expect(findings.join('\n')).not.toContain('erfunden-schluessel-31');
  });
});

describe('Umgebung je Dienst in der ausgelieferten compose.yml', () => {
  it('Betreiber-Zugang und Schlüssel des zweiten Faktors nur im Programm', () => {
    expect(composeSourceEnvFindings(SHIPPED_COMPOSE, SECRET_EXAMPLES)).toEqual([]);
  });

  // Ohne diesen Gegentest bliebe die Prüfung oben auch grün, wenn sie die Datei gar nicht verstünde.
  it('erkennt an der ausgelieferten Datei den Schlüssel im Dienst ops', () => {
    expectOnly(
      composeSourceEnvFindings(
        withEnvironmentLine(SHIPPED_COMPOSE, 'ops', 'FLOVU_OPERATOR_TOTP_KEY: x'),
        SECRET_EXAMPLES,
      ),
      NAME.ops,
      'FLOVU_OPERATOR_TOTP_KEY',
    );
  });
});
