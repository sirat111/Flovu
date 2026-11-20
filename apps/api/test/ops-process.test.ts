import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { flush } from '../ops/ops-process.js';

// `flush` wartet, bis alles Geschriebene beim Strom angekommen ist, und sagt, ob das Schreiben scheiterte. Wer das
// Ergebnis nicht braucht, wartet wie bisher nur.

function sink(fail: Error | undefined): Writable {
  const stream = new Writable({
    write(_chunk, _encoding, done) {
      done(fail);
    },
  });
  // Den Fehler meldet hier `flush`; ohne Zuhörer würfe der Strom ihn zusätzlich als Ereignis.
  stream.on('error', () => undefined);
  return stream;
}

describe('flush', () => {
  it('resolves without an error when everything was written', async () => {
    const stream = sink(undefined);
    stream.write('Zeile\n');
    expect(await flush(stream)).toBeUndefined();
  });

  it('resolves with the error when a write before it failed', async () => {
    const stream = sink(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
    stream.write('Zeile\n');
    expect(await flush(stream)).toBeInstanceOf(Error);
  });
});
