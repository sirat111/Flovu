import {
  MAX_CUSTOMER_STREAM_BYTES,
  readCustomerFolderStream,
} from '../../ops/customer-folder-stream.js';

// Läuft als eigener Kindprozess je Fall (`customer-folder-stream-memory.test.ts`): baut eine feindliche Zeile an der
// Stromgrenze unmittelbar als Byte-Puffer, ohne Zwischentexte, und misst, wie weit der Höchststand des
// Arbeitsspeichers beim Lesen über dem Stand davor liegt. Hebt schon der Aufbau den Höchststand, zählt das mit; die
// Messung kann so den Bedarf des Lesens nur überschätzen, nie verbergen. Ausgabe: eine JSON-Zeile auf stdout.
//
// Aufruf: node --expose-gc --import ./apps/api/demo/enable-ts.mjs apps/api/test/helpers/stream-memory-probe.ts <Fall>

const HEAD = '{"v":1,"files":{';

// `{"v":1,"files":{"k0":"","k1":"",…}}`, bis knapp an die Grenze.
function manyKeys(): Buffer {
  const buffer = Buffer.alloc(MAX_CUSTOMER_STREAM_BYTES);
  let at = buffer.write(HEAD);
  for (let index = 0; ; index += 1) {
    const entry = `${index === 0 ? '' : ','}"k${index}":""`;
    if (at + entry.length + 2 > buffer.byteLength) break;
    at += buffer.write(entry, at);
  }
  at += buffer.write('}}', at);
  return buffer.subarray(0, at);
}

// `{"v":1,"files":{"gerichte.csv":[[[…]]]}}`, so tief, wie die Grenze erlaubt.
function nestedLists(): Buffer {
  const head = `${HEAD}"gerichte.csv":`;
  const depth = Math.floor((MAX_CUSTOMER_STREAM_BYTES - head.length - 2) / 2);
  const buffer = Buffer.alloc(head.length + 2 * depth + 2);
  const at = buffer.write(head);
  buffer.fill(0x5b, at, at + depth);
  buffer.fill(0x5d, at + depth, at + 2 * depth);
  buffer.write('}}', at + 2 * depth);
  return buffer;
}

const CASES: Readonly<Record<string, () => Buffer>> = {
  'many-keys': manyKeys,
  'nested-lists': nestedLists,
};

const build = CASES[process.argv[2] ?? ''];
if (build === undefined) throw new Error('unknown case');
const input = build();

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

// Ohne `--expose-gc` fehlt `gc`; dann misst der Lauf mit dem Abfall des Aufbaus, also eher zu hoch.
const collect: unknown = Reflect.get(globalThis, 'gc');
if (typeof collect === 'function') collect();

const before = process.memoryUsage().rss;
const result = await readCustomerFolderStream(once(input), {
  notice: () => undefined,
  startTimer: () => () => undefined,
});
const growth = process.resourceUsage().maxRSS * 1024 - before;
process.stdout.write(`${JSON.stringify({ length: input.byteLength, result, growth })}\n`);
