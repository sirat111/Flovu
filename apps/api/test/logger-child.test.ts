import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  MAX_LINE_BYTES,
  PROBE_EVENT,
  PROTOTYPE_NAMED_KEYS,
  bigObject,
  expectBoundedLines,
  appLogLines,
  atLevel,
  byteLength,
  parseLine,
  phoneForms,
  probeLine,
  valueAt,
  withoutClock,
} from './helpers/log-capture.js';

// Regel 8: Die Bindungen eines Kind-Loggers stehen in jeder seiner Zeilen. Sie werden bereinigt wie ein
// Logobjekt: Feldnamen in jeder Tiefe, auf Ebene 6 nur einfache Werte (ein Objekt dort wird zu `[truncated]`), Platzhalter fuer fremde Objekte und
// Zyklen, und das Binden wirft nie. Das gilt fuer `log.child`, `request.log.child`, ein Kindeskind und
// `setBindings`.

// Erfundene, erkennbar unechte Werte.
const PHONE = '+49 30 23125 441';
const DEEP_PHONE = '+49 30 23125 442';
const GETTER_PHONE = '+49 30 23125 443';
const ROUTE_PHONE = '+49 30 23125 444';
const GRANDCHILD_PHONE = '+49 30 23125 445';
const REBOUND_PHONE = '+49 30 23125 446';

function expectNoPhone(line: string, phone: string): void {
  const text = withoutClock(line);
  const compact = text.replace(/\s/g, '');
  for (const form of phoneForms(phone)) {
    expect(text).not.toContain(form);
    expect(compact).not.toContain(form.replace(/\s/g, ''));
  }
}

// Bindet `bindings` an ein Kind des App-Loggers und schreibt eine Zeile; ein Wurf beim Binden oder Schreiben
// wird festgehalten, damit die Meldung den Grund nennt.
async function childLine(bind: (log: FastifyBaseLogger) => FastifyBaseLogger): Promise<string> {
  let thrown: unknown;
  const lines = await appLogLines((app) => {
    try {
      bind(app.log).info({ event: PROBE_EVENT }, 'probe child');
    } catch (error) {
      thrown = error;
    }
  });
  expect(thrown, 'der Logger hat geworfen').toBeUndefined();
  const line = probeLine(lines);
  expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
  return line;
}

describe('apps/api logger cleans the bindings of a child logger in every depth', () => {
  it('redacts a personal field on level 4 of a binding', async () => {
    const line = await childLine((log) =>
      log.child(atLevel(4, { order_id: 'order-ref-bound', contact_phone: PHONE })),
    );

    expect(line).toContain('order-ref-bound');
    expectNoPhone(line, PHONE);
  });

  it('writes [truncated] instead of a phone on level 7 of a binding', async () => {
    const line = await childLine((log) =>
      log.child({
        l1: {
          l2: {
            l3: { l4: { l5: { order_id: 'order-ref-l5', l6: { l7: { info: DEEP_PHONE } } } } },
          },
        },
      }),
    );

    expectNoPhone(line, DEEP_PHONE);
    expect(line).toContain('order-ref-l5');
    expect(line).toContain('[truncated]');
  });
});

describe('apps/api logger replaces foreign objects in a binding', () => {
  it('writes a Buffer in a binding as [binary n]', async () => {
    const line = await childLine((log) => log.child({ blob: Buffer.from(PHONE) }));

    expect(valueAt(parseLine(line), 'blob')).toEqual(expect.stringMatching(/^\[binary \d+\]$/));
  });

  it('writes a URL in a binding as [URL]', async () => {
    const line = await childLine((log) =>
      log.child({
        target: new URL(`https://beispiel.invalid/anruf?von=${encodeURIComponent(PHONE)}`),
      }),
    );

    expect(valueAt(parseLine(line), 'target')).toBe('[URL]');
    expect(line).not.toContain(encodeURIComponent(PHONE));
  });

  it('writes a cycle in a binding as [circular]', async () => {
    const node: Record<string, unknown> = { order_id: 'order-ref-cycle' };
    node['self'] = node;
    const line = await childLine((log) => log.child({ node }));

    expect(valueAt(parseLine(line), 'node', 'order_id')).toBe('order-ref-cycle');
    expect(valueAt(parseLine(line), 'node', 'self')).toBe('[circular]');
  });

  it('binds an object with a throwing getter without throwing', async () => {
    const hostile = {
      order_id: 'order-ref-getter',
      get contact_phone(): string {
        throw new Error(`Getter wirft bei ${GETTER_PHONE}`);
      },
    };
    const line = await childLine((log) => log.child({ hostile }));

    expect(line).toContain('order-ref-getter');
    expectNoPhone(line, GETTER_PHONE);
  });
});

describe('apps/api logger cleans bindings on every way of binding', () => {
  it('cleans the bindings of request.log.child in a route', async () => {
    const lines = await appLogLines(async (app) => {
      app.get('/api/log-probe/child', async (request) => {
        request.log
          .child({
            call: { caller: { contact: { from_number: ROUTE_PHONE } } },
            call_id: 'call-ref-route',
          })
          .info({ event: PROBE_EVENT }, 'probe route child');
        return { ok: true };
      });
      await app.inject({ method: 'GET', url: '/api/log-probe/child' });
    });
    const line = probeLine(lines);

    expect(line).toContain('call-ref-route');
    expect(parseLine(line)).toHaveProperty('reqId');
    expectNoPhone(lines.join('\n'), ROUTE_PHONE);
  });

  it('cleans the bindings of a grandchild', async () => {
    const line = await childLine((log) =>
      log
        .child({ order_id: 'order-ref-parent' })
        .child(atLevel(4, { quote_id: 'quote-ref-grandchild', contact_phone: GRANDCHILD_PHONE })),
    );

    expect(line).toContain('order-ref-parent');
    expect(line).toContain('quote-ref-grandchild');
    expectNoPhone(line, GRANDCHILD_PHONE);
  });

  it('cleans bindings set later with setBindings', async () => {
    const line = await childLine((log) => {
      const child = log.child({ order_id: 'order-ref-rebound' });
      // `setBindings` gehoert zu pino, nicht zum Logger-Typ von Fastify; zur Laufzeit hat jedes Kind sie.
      const setBindings: unknown = Reflect.get(child, 'setBindings');
      if (typeof setBindings !== 'function') throw new Error('setBindings fehlt am Kind-Logger');
      Reflect.apply(setBindings, child, [
        atLevel(4, { customer_ref: 'customer-ref-rebound', contact_phone: REBOUND_PHONE }),
      ]);
      return child;
    });

    expect(line).toContain('order-ref-rebound');
    expect(line).toContain('customer-ref-rebound');
    expectNoPhone(line, REBOUND_PHONE);
  });
});

describe('apps/api logger binds keys named like fields of Object.prototype', () => {
  it.each(PROTOTYPE_NAMED_KEYS)(
    'writes one readable line for a bound key %s',
    async (_label, make) => {
      const line = await childLine((log) => log.child({ order_id: 'order-ref-proto', ...make() }));

      expect(() => parseLine(line)).not.toThrow();
      expect(line).toContain('order-ref-proto');
    },
  );
});

const PREFIX_PHONE = '+49 30 23125 447';
const SERIALIZER_PHONE = '+49 30 23125 448';

function setBindingsOf(child: FastifyBaseLogger, bindings: Record<string, unknown>): void {
  // `setBindings` gehoert zu pino, nicht zum Logger-Typ von Fastify; zur Laufzeit hat jedes Kind sie.
  const setBindings: unknown = Reflect.get(child, 'setBindings');
  if (typeof setBindings !== 'function') throw new Error('setBindings fehlt am Kind-Logger');
  Reflect.apply(setBindings, child, [bindings]);
}

// Bindungen und Logobjekt haben je ein eigenes Budget; zusammen darf die Zeile die Grenze trotzdem nicht
// sprengen. Statt eines Wurfs entsteht dann eine kurze Ersatzzeile, die `event` und `reqId` behaelt.
describe('apps/api logger keeps a line with large bindings under 16 KB', () => {
  async function boundedChildLines(
    bind: (log: FastifyBaseLogger) => FastifyBaseLogger,
  ): Promise<string> {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        bind(app.log).info({ event: PROBE_EVENT, ...bigObject('o') }, 'probe big');
      } catch (error) {
        thrown = error;
      }
    });
    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    return probeLine(lines);
  }

  it('bounds a child with about 9 KB of bindings beside an object of about 9 KB', async () => {
    await boundedChildLines((log) => log.child(bigObject('b')));
  });

  it('bounds a grandchild with large bindings on both levels', async () => {
    await boundedChildLines((log) => log.child(bigObject('b')).child(bigObject('c')));
  });

  it('bounds a child after setBindings three times', async () => {
    await boundedChildLines((log) => {
      const child = log.child({});
      setBindingsOf(child, bigObject('b'));
      setBindingsOf(child, bigObject('c'));
      setBindingsOf(child, bigObject('d'));
      return child;
    });
  });

  it('bounds request.log.child with large bindings in a route and keeps the reqId', async () => {
    let thrown: unknown;
    const lines = await appLogLines(async (app) => {
      app.get('/api/log-probe/big-child', async (request) => {
        try {
          request.log
            .child(bigObject('b'))
            .info({ event: PROBE_EVENT, ...bigObject('o') }, 'probe big');
        } catch (error) {
          thrown = error;
        }
        return { ok: true };
      });
      await app.inject({ method: 'GET', url: '/api/log-probe/big-child' });
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    expect(parseLine(probeLine(lines))).toHaveProperty('reqId');
  });
});

describe('apps/api logger escapes the keys of bindings', () => {
  it('writes one valid line for keys with a quote and with a forged line', async () => {
    const lines = await appLogLines((app) => {
      app.log
        .child({ 'a"b': 1, 'a\n{"forged":"line"}\n': 2, order_id: 'order-ref-keys' })
        .info({ event: PROBE_EVENT }, 'probe keys');
    });
    const physical = lines
      .join('')
      .split('\n')
      .filter((line) => line.trim() !== '');

    expect(physical).toHaveLength(1);
    const [line = ''] = physical;
    expect(() => parseLine(line)).not.toThrow();
    expect(line).toContain('order-ref-keys');
    expect(parseLine(line)).not.toHaveProperty('forged');
  });
});

describe('apps/api logger respects the options of a child logger', () => {
  it('still throws for an unknown level, like pino', async () => {
    await appLogLines((app) => {
      expect(() => app.log.child({ a: 1 }, { level: 'bogus' })).toThrow();
    });
  });

  it('writes no phone that a serializer of the child returns for err', async () => {
    const lines = await appLogLines((app) => {
      app.log
        .child({}, { serializers: { err: () => ({ m: SERIALIZER_PHONE }) } })
        .error({ event: PROBE_EVENT, err: new Error('Absturz (erfunden)') }, 'probe serializer');
    });

    expectNoPhone(probeLine(lines), SERIALIZER_PHONE);
  });

  it('writes no phone from the message prefix of a child', async () => {
    const lines = await appLogLines((app) => {
      app.log
        .child({}, { msgPrefix: `Kunde ${PREFIX_PHONE} ` })
        .info({ event: PROBE_EVENT }, 'probe prefix');
    });

    expectNoPhone(probeLine(lines), PREFIX_PHONE);
  });
});

// Die Ersatzzeile fuer eine zu lange Zeile behaelt die Kennung der Anfrage. Ein Logger ohne Anfrage hat keine;
// ein gleichnamiges Feld tiefer im Logobjekt oder in einer Bindung ist keine Kennung und gehoert nicht hinein.
describe('apps/api logger takes the reqId of a replacement line only from Fastify', () => {
  // Jede Bindung bekommt ein eigenes Budget; sechs grosse Bindungen und ein grosses Logobjekt ergeben sicher eine
  // Zeile ueber 16 KB.
  function bigChain(log: FastifyBaseLogger): FastifyBaseLogger {
    return ['b', 'c', 'd', 'e', 'f', 'g'].reduce(
      (child, prefix) => child.child(bigObject(prefix)),
      log,
    );
  }

  it.each([
    [
      'in the logged object',
      (log: FastifyBaseLogger) =>
        bigChain(log).info(
          { event: PROBE_EVENT, ctx: { reqId: 'falsch-1' }, ...bigObject('o') },
          'probe too long',
        ),
    ],
    [
      'in a binding',
      (log: FastifyBaseLogger) =>
        bigChain(log.child({ ctx: { reqId: 'falsch-1' } })).info(
          { event: PROBE_EVENT, ...bigObject('o') },
          'probe too long',
        ),
    ],
  ])('writes no nested reqId %s into the replacement line', async (_label, write) => {
    const lines = await appLogLines((app) => {
      write(app.log);
    });
    const replacements = lines
      .map(parseLine)
      .filter((line) => line['event'] === 'log_line_too_long');

    expectBoundedLines(lines);
    expect(replacements).toHaveLength(1);
    const [replacement] = replacements;
    expect(replacement).toMatchObject({ original_event: PROBE_EVENT });
    expect(JSON.stringify(replacement)).not.toContain('falsch-1');
    expect(replacement).not.toHaveProperty('reqId');
  });
});
