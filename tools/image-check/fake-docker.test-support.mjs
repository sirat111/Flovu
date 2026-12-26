// Vor cli.mjs geladen (`node --import`): ersetzt den Start von `docker` durch Antworten aus dem Speicher und die
// Pausen durch keine, damit der echte Ablauf ohne Docker, Netz und Wartezeit läuft. Jeder Aufruf steht als Zeile
// `CALL <json>` in der Ausgabe. FAKE_PULLS: je Ladeversuch der Fehlertext, leer heißt geladen. FAKE_NO_IMAGE=1: Das
// geprüfte oder gezeigte Image liegt nicht auf dem Rechner. FAKE_NOT_STARTED: Container, deren Aufruf diesen Text enthält,
// startet Docker nicht; FAKE_NOT_STARTED_REASON ist der Grund dafür.
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import childProcess from 'node:child_process';
import { PassThrough } from 'node:stream';
import timers from 'node:timers/promises';
import { baseImageFromDockerfile } from './image-check.mjs';
import { readFileSync } from 'node:fs';

const BASE = baseImageFromDockerfile(
  readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8'),
  'ops',
);
const pulls = JSON.parse(process.env.FAKE_PULLS ?? '[]');
const nodeSize = process.env.FAKE_NODE_SIZE ?? '10';
let present = false;

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
const failed = (code, stderr = '') => ({ code, stdout: '', stderr });

function pull() {
  const error = pulls.shift() ?? '';
  if (error !== '') return failed(1, error);
  present = true;
  return ok(BASE);
}

function listing(args) {
  const all = args.join(' ');
  const refused = process.env.FAKE_NOT_STARTED;
  if (refused !== undefined && all.includes(refused)) {
    const reason = process.env.FAKE_NOT_STARTED_REASON ?? 'no space left on device';
    return failed(125, `docker: Error response from daemon: ${reason}\n`);
  }
  const ofBase = args.includes(BASE);
  if (ofBase && !present) {
    return failed(125, `Unable to find image '${BASE}' locally\ndocker: TLS handshake timeout\n`);
  }
  if (all.includes('%y %m')) {
    return ok(`f 755 0 0 ${ofBase ? '10' : nodeSize} 1.0 /usr/local/bin/node\0`);
  }
  if (all.includes('-writable')) return ok('A /app/package.json\0A /usr/local/bin/node\0');
  if (all.includes('grep')) return ok('/app/apps/api/src/server.ts:0\n');
  if (all.includes('_journal.json')) return ok('{"entries":[{"idx":0,"tag":"0000_erfunden"}]}');
  if (all.includes('-mindepth')) return ok('/usr/local/bin/node\0');
  if (all.includes('-print0')) return ok('/app/apps/api/src/server.ts\0');
  return failed(1);
}

function answer(args) {
  if (args[0] === 'version') return ok('29.0.0\n');
  if (args[0] === 'pull') return pull();
  if (args[0] === 'history') return ok('RUN erfunden\n');
  if (args[0] === 'run') return listing(args);
  if (args[0] === 'image' && args.includes(BASE)) return present ? ok('sha256:x\n') : failed(1);
  if (args[0] === 'image' && process.env.FAKE_NO_IMAGE === '1') return failed(1, 'No such image\n');
  if (args[0] === 'image') return ok('{"User":"node","WorkingDir":"/app","Env":[]}\n');
  return ok();
}

childProcess.spawn = (_command, args) => {
  process.stdout.write(`CALL ${JSON.stringify(args)}\n`);
  const { code, stdout, stderr } = answer(args);
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => true;
  child.stdout.end(stdout);
  child.stderr.end(stderr);
  // `close` kommt wie bei Node erst, wenn beide Ausgaben gelesen sind.
  let open = 2;
  const closed = () => {
    open -= 1;
    if (open === 0) child.emit('close', code);
  };
  child.stdout.on('end', closed);
  child.stderr.on('end', closed);
  return child;
};
timers.setTimeout = async () => undefined;
syncBuiltinESMExports();
