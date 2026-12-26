// `pnpm check:proxy` — prüft den Türsteher (Traefik, ADR 0061) mit den Einstellungen aus deploy/proxy
// lokal in Docker. Nicht Teil von `pnpm check`: braucht Docker.
//
// Aufbau wie auf dem Server (ADR 0059 Frage 2): ein äußeres Netz mit IPv4 und IPv6 für Absender und
// Türsteher, ein inneres nur für Türsteher und Programm. Das Programm ist ein Stellvertreter
// (echo-backend.mjs), der zurückmeldet, was bei ihm ankommt; fluvos eigene Seite der Betriebsart prüfen
// die Tests in apps/api. Drei Absender-Container: zwei im selben IPv6-/64, einer in einem anderen.
//
// Geprüft: Einstellungen (nur Datei-Anbieter, kein Dashboard, keine API, keine Versionsprüfung, Bremsen
// mit /64), echte Absender-Adresse für IPv4 und IPv6 trotz gefälschter Angabe, Rechnername unverändert,
// HSTS und Sicherheits-Header, Port 80 (/api → 403, Seiten → HTTPS), getrennte Bremsen je Absender und je
// /64, getrennte Töpfe für Drucker, übrigen Verkehr und Betreiber-Bereich, Betreiber-Wege nur unter dessen
// Namen, Protokoll des Türstehers ohne Adressen, Rechnernamen, Pfade und Kopfzeilen — auch nach provozierten
// Fehlern. Alles Angelegte wird wieder entfernt.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { docker } from '../image-check/docker.mjs';
import {
  dynamicConfigFindings,
  forwardingFindings,
  logFindings,
  operatorPathFindings,
  plaintextFindings,
  staticConfigFindings,
  throttleFindings,
  transportFindings,
} from './proxy-check.mjs';
import { SERVER_COMPOSE, readPins } from '../pin-check/pin-check.mjs';
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROXY_DIR = join(ROOT, 'deploy', 'proxy');
const TOOL_DIR = join(ROOT, 'tools', 'proxy-check');

// Feste Adressen aus Bereichen, die sonst niemand nutzt; Rechnername ist erkennbar unecht.
const EDGE_V4 = '10.154.0.0/24';
const EDGE_V6 = 'fd00:154::/56';
const INNER_V4 = '10.155.0.0/24';
const PROXY_V4 = '10.154.0.2';
const PROXY_V6 = 'fd00:154::2';
const PROXY_INNER = '10.155.0.2';
const BACKEND_INNER = '10.155.0.3';
const CLIENTS = [
  { name: 'a', v4: '10.154.0.50', v6: 'fd00:154:0:1::50' },
  { name: 'b', v4: '10.154.0.51', v6: 'fd00:154:0:1::51' }, // selbes /64 wie a
  { name: 'c', v4: '10.154.0.52', v6: 'fd00:154:0:2::52' }, // anderes /64
];
const HOST = 'app.fluvo-check.test';
// Eigener Name des Betreiber-Bereichs (ADR 0071 Punkt 1), ebenso erfunden.
const OPERATOR_HOST = 'betrieb.fluvo-check.test';
// Mehr als der Vorrat des Betreiber-Topfs (60).
const OPERATOR_FLOOD = 150;
const SPOOFED = '203.0.113.66';
// Nicht die Vorgabe aus dynamic/fluvo.yml: so belegt die Prüfung auch, dass der Wert aus der Umgebung greift.
const HSTS_SECONDS = '31536000';
const HTTPS_PORT = '8443';

const READY_DEADLINE_MS = 60_000;
const READY_RETRY_MS = 500;
// Mehr als der Vorrat beider Töpfe (300 bzw. 20), damit eine Bremse sicher greift.
const GENERAL_FLOOD = 400;
const PRINTER_FLOOD = 60;
// Wenige Anfragen, die ein frischer Topf ohne Bremse trägt; ein geteilter, eben geleerter Topf nicht.
const PROBE = 50;
// Für den geteilten Topf: mehr, als in einigen Sekunden zwischen Flut und Probe nachfließt (10 je s).
const SHARED_PROBE = 150;

const suffix = randomBytes(4).toString('hex');
const name = (part) => `fluvo-proxy-check-${part}-${suffix}`;
const created = { containers: [], networks: [] };

function fail(message) {
  throw new Error(message);
}

async function run(args, timeoutMs) {
  const result = await docker(args, timeoutMs === undefined ? {} : { timeoutMs });
  if (result.code !== 0) {
    const detail = result.stderr.trim().split('\n').slice(-3).join('\n');
    fail(`docker ${args[0]} ${args[1] ?? ''} fehlgeschlagen:\n${detail}`);
  }
  return result.stdout.trim();
}

const mount = (source, target) => [
  '--mount',
  `type=bind,source=${source},target=${target},readonly`,
];

async function setUp(nodeImage, traefikImage) {
  const edge = name('edge');
  const inner = name('inner');
  // Jeder Name wird vor dem Anlegen vorgemerkt: auch ein halb angelegter Container wird wieder entfernt.
  created.networks.push(edge);
  await run(['network', 'create', '--ipv6', '--subnet', EDGE_V4, '--subnet', EDGE_V6, edge]);
  created.networks.push(inner);
  await run(['network', 'create', '--internal', '--subnet', INNER_V4, inner]);

  const backend = name('fluvo');
  created.containers.push(backend);
  await run(
    [
      'run',
      '--detach',
      '--name',
      backend,
      '--network',
      inner,
      '--ip',
      BACKEND_INNER,
      '--network-alias',
      'fluvo',
      '--user',
      'node',
      '--read-only',
      ...mount(join(TOOL_DIR, 'echo-backend.mjs'), '/srv/echo-backend.mjs'),
      nodeImage,
      'node',
      '/srv/echo-backend.mjs',
    ],
    600_000,
  );

  // Ohne Root, nur lesbar, ohne Docker-Socket; Einstellungen nur aus deploy/proxy.
  const proxy = name('traefik');
  created.containers.push(proxy);
  await run(
    [
      'create',
      '--name',
      proxy,
      '--network',
      edge,
      '--ip',
      PROXY_V4,
      '--ip6',
      PROXY_V6,
      '--user',
      '65534:65534',
      '--read-only',
      '--cap-drop',
      'ALL',
      '-e',
      `FLOVU_PUBLIC_HTTPS_PORT=${HTTPS_PORT}`,
      '-e',
      `FLOVU_HSTS_SECONDS=${HSTS_SECONDS}`,
      '-e',
      `FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`,
      // Wie Compose ohne Zeile in server.env: alle erlaubt (ADR 0071 Nachtrag 2026-12-11).
      '-e',
      'FLOVU_OPERATOR_ALLOW=0.0.0.0/0,::/0',
      ...mount(join(PROXY_DIR, 'traefik.yml'), '/etc/traefik/traefik.yml'),
      ...mount(join(PROXY_DIR, 'dynamic'), '/etc/traefik/dynamic'),
      traefikImage,
    ],
    600_000,
  );
  await run(['network', 'connect', '--ip', PROXY_INNER, inner, proxy]);
  await run(['start', proxy]);

  for (const client of CLIENTS) {
    const container = name(`client-${client.name}`);
    created.containers.push(container);
    await run([
      'run',
      '--detach',
      '--name',
      container,
      '--network',
      edge,
      '--ip',
      client.v4,
      '--ip6',
      client.v6,
      '--user',
      'node',
      '--read-only',
      ...mount(join(TOOL_DIR, 'probe.mjs'), '/srv/probe.mjs'),
      nodeImage,
      'sleep',
      'infinity',
    ]);
    client.container = container;
  }
  return { proxy };
}

async function probe(client, task) {
  const out = await run(['exec', client.container, 'node', '/srv/probe.mjs', JSON.stringify(task)]);
  const result = JSON.parse(out.split('\n').at(-1) ?? '{}');
  if (result.error !== undefined)
    fail(`Absender ${client.name}: Anfrage gescheitert (${result.error})`);
  return result;
}

const https = (address, path) =>
  `https://${address.includes(':') ? `[${address}]` : address}:${HTTPS_PORT}${path}`;

async function waitForProxy(client) {
  const deadline = Date.now() + READY_DEADLINE_MS;
  while (Date.now() < deadline) {
    const out = await docker([
      'exec',
      client.container,
      'node',
      '/srv/probe.mjs',
      JSON.stringify({ kind: 'request', url: https(PROXY_V4, '/ready') }),
    ]);
    if (out.code === 0 && /"status":200/.test(out.stdout)) return;
    await delay(READY_RETRY_MS);
  }
  fail('Türsteher antwortet nicht.');
}

async function checks(proxy) {
  const [a, b, c] = CLIENTS;
  const findings = [];
  const report = (label, list) => {
    console.log(`${list.length === 0 ? 'ok    ' : 'FEHLER'} ${label}`);
    findings.push(...list);
  };

  await waitForProxy(a);

  for (const [family, proxyAddress, clientAddress] of [
    ['IPv4', PROXY_V4, a.v4],
    ['IPv6', PROXY_V6, a.v6],
  ]) {
    const response = await probe(a, {
      kind: 'request',
      url: https(proxyAddress, '/api/orders?view=open'),
      servername: HOST,
      headers: { host: HOST, 'x-forwarded-for': SPOOFED, 'x-forwarded-host': 'spoofed.invalid' },
    });
    report(
      `${family}: echte Absender-Adresse, Rechnername, HSTS, Sicherheits-Header`,
      forwardingFindings(response, {
        label: family,
        clientIp: clientAddress,
        host: HOST,
        proxySocket: PROXY_INNER,
        hstsSeconds: HSTS_SECONDS,
      }),
    );
  }

  const plaintext = (path) => ({
    kind: 'request',
    url: `http://${PROXY_V4}:8080${path}`,
    headers: { host: HOST },
  });
  report(
    'Port 80: /api abgelehnt, Seiten auf HTTPS umgeleitet',
    plaintextFindings(
      {
        api: await probe(a, plaintext('/api/cloudprnt?token=x')),
        page: await probe(a, plaintext('/heute')),
      },
      { pageLocation: `https://${HOST}:${HTTPS_PORT}/heute` },
    ),
  );

  const operatorRequest = (host, path = '/api/operator/session') => ({
    kind: 'request',
    url: https(PROXY_V4, path),
    servername: host,
    headers: { host },
  });
  // Gegenproben unter dem Restaurant-Namen: Schreibweisen, unter denen das Programm /api/operator sähe, und echte
  // Restaurant-Wege, die die Sperre nicht treffen darf.
  const OPERATOR_VARIANTS = [
    '/API/operator/session',
    '/Api/Operator/session',
    '/api//operator/session',
    '//api/operator/session',
    '/api/operator;x/session',
    '/api/operator;jsessionid=1',
    '/api/operatorx',
    '/api/%6Fperator/session',
    '/api/operator%2Fsession',
  ];
  const RESTAURANT_PATHS = ['/api/orders', '/api/operat', '/heute'];
  const responses = async (host, paths) =>
    Object.fromEntries(
      await Promise.all(
        paths.map(async (path) => [path, await probe(a, operatorRequest(host, path))]),
      ),
    );
  report(
    'Betreiber-Bereich: /api/operator nur unter eigenem Namen, sonst 403 am Türsteher (jede Schreibweise)',
    operatorPathFindings(
      {
        operator: await probe(a, operatorRequest(OPERATOR_HOST)),
        elsewhere: await probe(a, operatorRequest(HOST)),
        variants: await responses(HOST, OPERATOR_VARIANTS),
        restaurant: await responses(HOST, RESTAURANT_PATHS),
      },
      { operatorHost: OPERATOR_HOST },
    ),
  );
  const operatorPlaintext = (path) => ({
    kind: 'request',
    url: `http://${PROXY_V4}:8080${path}`,
    headers: { host: OPERATOR_HOST },
  });
  report(
    'Betreiber-Name, Port 80: /api abgelehnt, Seiten auf HTTPS umgeleitet',
    plaintextFindings(
      {
        api: await probe(a, operatorPlaintext('/api/operator/session')),
        page: await probe(a, operatorPlaintext('/konten')),
      },
      { pageLocation: `https://${OPERATOR_HOST}:${HTTPS_PORT}/konten` },
    ),
  );

  const flood = async (client, address, path, count, host) =>
    (
      await probe(client, {
        kind: 'burst',
        url: https(address, path),
        count,
        ...(host === undefined ? {} : { headers: { host }, servername: host }),
      })
    ).statuses;

  report(
    'IPv4: Absender a wird gebremst',
    throttleFindings('a', await flood(a, PROXY_V4, '/api/menu', GENERAL_FLOOD), {
      expectThrottled: true,
    }),
  );
  report(
    'IPv4: Absender b danach ungebremst',
    throttleFindings('b', await flood(b, PROXY_V4, '/api/menu', PROBE), {
      expectThrottled: false,
    }),
  );
  report(
    'Drucker-Topf von a unberührt vom vollen allgemeinen Topf',
    throttleFindings('a Drucker', await flood(a, PROXY_V4, '/api/cloudprnt', 10), {
      expectThrottled: false,
    }),
  );
  report(
    'Betreiber-Topf von a unberührt vom vollen allgemeinen Topf',
    throttleFindings(
      'a Betreiber',
      await flood(a, PROXY_V4, '/api/operator/session', 10, OPERATOR_HOST),
      { expectThrottled: false },
    ),
  );
  report(
    'IPv6: Absender a wird gebremst',
    throttleFindings('a', await flood(a, PROXY_V6, '/api/menu', GENERAL_FLOOD), {
      expectThrottled: true,
    }),
  );
  report(
    'IPv6: b im selben /64 teilt den Topf',
    throttleFindings('b', await flood(b, PROXY_V6, '/api/menu', SHARED_PROBE), {
      expectThrottled: true,
    }),
  );
  report(
    'IPv6: c im anderen /64 ungebremst',
    throttleFindings('c', await flood(c, PROXY_V6, '/api/menu', PROBE), { expectThrottled: false }),
  );
  report(
    'Drucker-Topf von c wird gebremst',
    throttleFindings('c Drucker', await flood(c, PROXY_V6, '/api/cloudprnt', PRINTER_FLOOD), {
      expectThrottled: true,
    }),
  );
  report(
    'allgemeiner Topf von c unberührt vom vollen Drucker-Topf',
    throttleFindings('c', await flood(c, PROXY_V6, '/api/menu', PROBE), { expectThrottled: false }),
  );
  report(
    'Betreiber-Topf von c wird gebremst',
    throttleFindings(
      'c Betreiber',
      await flood(c, PROXY_V6, '/api/operator/session', OPERATOR_FLOOD, OPERATOR_HOST),
      { expectThrottled: true },
    ),
  );
  report(
    'allgemeiner Topf von c unberührt vom vollen Betreiber-Topf',
    throttleFindings('c', await flood(c, PROXY_V6, '/api/menu', PROBE), { expectThrottled: false }),
  );

  // Fehler provozieren, die der Türsteher protokollieren könnte: kaputte Anfragen auf beiden Ports, Klartext
  // auf den HTTPS-Port, Programm nicht erreichbar. Jede muss den Türsteher erreicht haben und dort enden:
  // kaputte Anfragen mit 400, Klartext auf dem HTTPS-Port mit 404 (dort gibt es nur Wege über TLS).
  const broken = [
    [
      'kaputte Anfrage auf Port 80',
      400,
      {
        host: PROXY_V4,
        port: 8080,
        tls: false,
        payload: `KAPUTT /api/x?${SPOOFED} HTTP/9\r\nHost: ${HOST}\r\n\r\n`,
      },
    ],
    [
      'kaputte Anfrage über HTTPS',
      400,
      {
        host: PROXY_V6,
        port: Number(HTTPS_PORT),
        tls: true,
        payload: `GET /api/x HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: -1\r\n\r\n`,
      },
    ],
    [
      'Klartext auf den HTTPS-Port',
      404,
      {
        host: PROXY_V4,
        port: Number(HTTPS_PORT),
        tls: false,
        payload: `GET /api/x?${SPOOFED} HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`,
      },
    ],
  ];
  const unanswered = [];
  for (const [label, status, task] of broken) {
    const { firstLine } = await probe(b, { kind: 'raw', ...task });
    const [protocol, code] = firstLine.split(' ');
    if (!protocol?.startsWith('HTTP/1.') || code !== String(status)) {
      unanswered.push(`${label}: Antwort ${firstLine || 'keine'}`);
    }
  }
  report('kaputte Anfragen erreichen den Türsteher und werden abgelehnt', unanswered);
  await run(['stop', '--time', '5', name('fluvo')]);
  const unreachable = await probe(b, {
    kind: 'request',
    url: https(PROXY_V6, '/api/unreachable'),
    servername: HOST,
    headers: { host: HOST, 'x-forwarded-for': SPOOFED },
  });
  report(
    'Programm nicht erreichbar → Fehler des Türstehers',
    unreachable.status === 502 ? [] : [`Programm weg: Status ${unreachable.status}`],
  );

  const logs = await docker(['logs', proxy]);
  if (logs.code !== 0) fail('Protokoll des Türstehers ließ sich nicht lesen.');
  const logText = `${logs.stdout}\n${logs.stderr}`;
  const secrets = {
    Rechnername: HOST,
    'Betreiber-Name': OPERATOR_HOST,
    'gefälschte Angabe': SPOOFED,
    Pfad: '/api/',
  };
  for (const client of CLIENTS) {
    secrets[`Adresse ${client.name} (IPv4)`] = client.v4;
    secrets[`Adresse ${client.name} (IPv6)`] = client.v6;
  }
  // Ehrlich ausweisen, wie viel zu prüfen war: ein leeres Protokoll belegt nur, dass nichts geschrieben wurde.
  const logLines = logText.split('\n').filter((line) => line.trim() !== '').length;
  report(
    `Protokoll des Türstehers (${logLines} Zeilen) ohne Adressen, Rechnernamen, Pfade`,
    logFindings(logText, secrets),
  );
  return findings;
}

// Was sich nicht entfernen lässt, wird mit Namen gemeldet; was gar nicht erst entstand, ist kein Fehler.
async function remove(args, label) {
  try {
    const result = await docker(args);
    if (result.code === 0 || /no such (container|network)|not found/i.test(result.stderr)) return;
  } catch {
    // Frist überschritten oder Docker nicht startbar: unten mit Namen gemeldet.
  }
  console.error(`Hinweis: ${label} ließ sich nicht entfernen — von Hand: docker ${args.join(' ')}`);
}

let cleaning;
function cleanUp() {
  cleaning ??= (async () => {
    for (const container of [...created.containers].reverse()) {
      await remove(['rm', '--force', container], `Container ${container}`);
    }
    for (const network of [...created.networks].reverse()) {
      await remove(['network', 'rm', network], `Netz ${network}`);
    }
  })();
  return cleaning;
}

let exitCode = 1;
const onSignal = async () => {
  console.error('Abbruch — entferne Container und Netze …');
  await cleanUp();
  process.exit(130);
};
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

try {
  const configFindings = [
    ...staticConfigFindings(readFileSync(join(PROXY_DIR, 'traefik.yml'), 'utf8')),
    ...dynamicConfigFindings(readFileSync(join(PROXY_DIR, 'dynamic', 'fluvo.yml'), 'utf8')),
    ...transportFindings(readFileSync(join(PROXY_DIR, 'dynamic', 'fluvo.yml'), 'utf8')),
  ];
  if (configFindings.length > 0) fail(`Einstellungen:\n  ${configFindings.join('\n  ')}`);
  console.log('ok     Einstellungen: nur Datei-Anbieter, nichts nach außen, Bremsen mit /64');

  const { node, traefik } = readPins(ROOT);
  if (node === undefined) fail('Dockerfile: Node-Image nicht mit Tag und Digest festgeschrieben.');
  if (traefik === undefined) {
    fail(`${SERVER_COMPOSE}: Image des Türstehers nicht mit Tag und Digest festgeschrieben.`);
  }
  console.log(`…      Türsteher ${traefik.split('@')[0]}`);

  const { proxy } = await setUp(node, traefik);
  const findings = await checks(proxy);
  if (findings.length === 0) {
    console.log('\ncheck:proxy bestanden.');
    exitCode = 0;
  } else {
    console.error(`\ncheck:proxy: ${findings.length} Befund(e):\n  ${findings.join('\n  ')}`);
  }
} catch (error) {
  console.error(
    `\ncheck:proxy abgebrochen: ${error instanceof Error ? error.message : 'unbekannt'}`,
  );
} finally {
  await cleanUp();
}
process.exit(exitCode);
