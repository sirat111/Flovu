// Vor dem Start-Hook geladen: Seine Uhr geht fünfmal langsamer, alle Fristen im selben Verhältnis
// (nur `timeout` von `execFile` nicht). Auf einem ausgelasteten
// Rechner liefe sonst eine davon ab, und der Test sähe die Frist statt dessen, was er prüft.
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

const FACTOR = 5;
const { now } = Date;
const start = now();
Date.now = () => start + Math.round((now() - start) / FACTOR);

const wait = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => wait(callback, ms * FACTOR, ...args);

const sleep = timers.setTimeout;
timers.setTimeout = (ms, ...args) => sleep(ms * FACTOR, ...args);
syncBuiltinESMExports();
