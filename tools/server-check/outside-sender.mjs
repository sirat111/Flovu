// Der Absender von außerhalb von Docker für `pnpm check:server-stack --host-addresses` (stack.mjs). Eigene Datei, weil nur
// dieser Teil am Netz des Rechners selbst arbeitet (Netz-Namensraum, sudo) statt an der Aufstellung in Docker.
import { spawn, spawnSync } from 'node:child_process';
import { HOST, SPOOFED } from './stack-requests.mjs';

// Ein Absender von außerhalb von Docker, wie Verkehr aus dem Internet: eigener Netz-Namensraum, über ein
// veth-Paar mit dem Rechner verbunden, Adressen aus dem Testbereich (198.18.0.0/15, ULA). Er trifft die
// veröffentlichten Ports über eine Schnittstelle, die nicht zu Docker gehört — derselbe Weg wie eth0. Anfragen
// vom Rechner selbst taugen dafür nicht: Docker schreibt deren Absender immer auf den Gateway des Netzes um.
export const OUTSIDE = {
  namespace: 'fluvo-outside',
  hostLink: 'fluvo-out-h',
  nsLink: 'fluvo-out-n',
  hostV4: '198.18.0.1',
  clientV4: '198.18.0.2',
  hostV6: 'fd18:157::1',
  clientV6: 'fd18:157::2',
};

function sudo(args) {
  return spawnSync('sudo', ['-n', ...args], { encoding: 'utf8', timeout: 30_000 });
}

export function removeOutside() {
  sudo(['ip', 'netns', 'del', OUTSIDE.namespace]);
  sudo(['ip', 'link', 'del', OUTSIDE.hostLink]);
}

export function setUpOutside() {
  removeOutside();
  const ns = (...args) => ['ip', 'netns', 'exec', OUTSIDE.namespace, ...args];
  const steps = [
    ['ip', 'netns', 'add', OUTSIDE.namespace],
    ['ip', 'link', 'add', OUTSIDE.hostLink, 'type', 'veth', 'peer', 'name', OUTSIDE.nsLink],
    ['ip', 'link', 'set', OUTSIDE.nsLink, 'netns', OUTSIDE.namespace],
    ['ip', 'addr', 'add', `${OUTSIDE.hostV4}/24`, 'dev', OUTSIDE.hostLink],
    ['ip', '-6', 'addr', 'add', `${OUTSIDE.hostV6}/64`, 'dev', OUTSIDE.hostLink, 'nodad'],
    ['ip', 'link', 'set', OUTSIDE.hostLink, 'up'],
    ns('ip', 'link', 'set', 'lo', 'up'),
    ns('ip', 'addr', 'add', `${OUTSIDE.clientV4}/24`, 'dev', OUTSIDE.nsLink),
    ns('ip', '-6', 'addr', 'add', `${OUTSIDE.clientV6}/64`, 'dev', OUTSIDE.nsLink, 'nodad'),
    ns('ip', 'link', 'set', OUTSIDE.nsLink, 'up'),
    ns('ip', 'route', 'add', 'default', 'via', OUTSIDE.hostV4),
    ns('ip', '-6', 'route', 'add', 'default', 'via', OUTSIDE.hostV6),
    ['sysctl', '-q', '-w', 'net.ipv6.conf.all.forwarding=1'],
  ];
  for (const step of steps) {
    const result = sudo(step);
    if (result.status !== 0)
      return `Absender von außen nicht einrichtbar (${step.slice(0, 3).join(' ')})`;
  }
  return undefined;
}

// Der Absender hält seine Verbindung offen, bis der Türsteher befragt ist: eine geschlossene Verbindung steht
// nicht mehr in dessen Verbindungstabelle. Node vom Rechner, im Namensraum gestartet; endet von selbst.
export function outsideConnect(target, httpsPort) {
  const script = [
    "const https = require('node:https');",
    'const agent = new https.Agent({ keepAlive: true });',
    `const r = https.request({ host: '${target}', port: ${httpsPort}, path: '/api/health', agent, rejectUnauthorized: false, headers: { host: '${HOST}', 'x-forwarded-for': '${SPOOFED}' } }, (s) => { s.resume(); s.on('end', () => console.log('status ' + s.statusCode)); });`,
    "r.on('error', () => console.log('status 0'));",
    'r.end();',
    'setTimeout(() => process.exit(0), 30000);',
  ].join('\n');
  const child = spawn(
    'sudo',
    ['-n', 'ip', 'netns', 'exec', OUTSIDE.namespace, process.execPath, '-e', script],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const status = new Promise((done) => {
    let out = '';
    const timer = setTimeout(() => done(0), 15_000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const match = /status (\d+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        done(Number(match[1]));
      }
    });
    child.on('exit', () => {
      clearTimeout(timer);
      done(0);
    });
  });
  return { status, close: () => child.kill('SIGTERM') };
}

export async function outsideStatus(httpsPort) {
  const connection = outsideConnect(OUTSIDE.hostV4, httpsPort);
  const status = await connection.status;
  connection.close();
  return status;
}
