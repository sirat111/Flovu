import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  MAX_LINE_BYTES,
  PROBE_EVENT,
  PROTOTYPE_NAMED_KEYS,
  appLogTo,
  expectBoundedLines,
  keyCount,
  appLogLines,
  byteLength,
  deepFreeze,
  parseLine,
  phoneForms,
  probeLine,
  valueAt,
} from './helpers/log-capture.js';

// Regel 8: Ein Logaufruf darf nie selbst einen Fehler ausloesen und nie eine Zeile verlieren, egal was der
// Aufrufer hineingibt. Fremde Objekte (Puffer, URL, Netzobjekte, Klassen) erscheinen nur als Platzhalter mit
// ihrem Typ, Zyklen als `[circular]`, und jede Zeile bleibt klein.

// Erfundene, erkennbar unechte Werte.
const PHONE = '+49 30 23125 401';
const GETTER_PHONE = '+49 30 23125 402';
const DEEP_PHONE = '+49 30 23125 403';
const HEADER_PHONE = '+49 30 23125 404';
const FROZEN_PHONE = '+49 30 23125 405';
const FROZEN_DEEP_PHONE = '+49 30 23125 406';

const BINARY = /^\[binary \d+\]$/;

const cpuMsSince = (before: NodeJS.CpuUsage): number => {
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1_000;
};

interface LoggedValue {
  readonly line: string;
  readonly value: unknown;
  // Rechenzeit nur des Logaufrufs, ohne Aufbau und Abbau der App. Nicht die Uhr: Ein ausgelasteter Rechner laesst den
  // Test warten, aber nicht laenger rechnen.
  readonly cpuMs: number;
}

// Schreibt `value` unter dem Schluessel `value` und liefert die eine Zeile; ein Wurf des Loggers wird
// festgehalten statt den Test vorzeitig zu beenden, damit die Meldung den Grund nennt.
async function logValue(value: unknown): Promise<LoggedValue> {
  let thrown: unknown;
  let cpuMs = 0;
  const lines = await appLogLines((app) => {
    const before = process.threadCpuUsage();
    try {
      app.log.info({ event: PROBE_EVENT, order_id: 'order-ref-probe', value }, 'probe');
    } catch (error) {
      thrown = error;
    }
    cpuMs = cpuMsSince(before);
  });
  expect(thrown, 'der Logger hat geworfen').toBeUndefined();
  const line = probeLine(lines);
  expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
  expect(line).toContain('order-ref-probe');
  return { line, value: valueAt(parseLine(line), 'value'), cpuMs };
}

class CallerCard {
  readonly caller = PHONE;
}

describe('apps/api logger replaces binary and foreign objects by a placeholder', () => {
  const backing = new ArrayBuffer(16);
  it.each([
    ['a Buffer', () => Buffer.from(PHONE), BINARY],
    ['a Uint8Array', () => new TextEncoder().encode(PHONE), BINARY],
    ['an ArrayBuffer', () => new TextEncoder().encode(PHONE).buffer, BINARY],
    ['a DataView', () => new DataView(backing), BINARY],
    [
      'a URL',
      () => new URL(`https://beispiel.invalid/anruf?von=${encodeURIComponent(PHONE)}`),
      '[URL]',
    ],
    ['a fetch Response', () => new Response(`Antwort fuer ${PHONE}`), '[Response]'],
    ['an AbortSignal', () => new AbortController().signal, '[AbortSignal]'],
    ['a Map', () => new Map([['caller', PHONE]]), '[Map]'],
    ['a Set', () => new Set([PHONE]), '[Set]'],
    ['a Promise', () => Promise.resolve(PHONE), '[Promise]'],
    ['an instance of a class', () => new CallerCard(), '[CallerCard]'],
  ] as const)('writes %s as its placeholder', async (_label, make, expected) => {
    const { line, value } = await logValue(make());

    if (typeof expected === 'string') expect(value).toBe(expected);
    else expect(value).toEqual(expect.stringMatching(expected));
    for (const form of phoneForms(PHONE)) expect(line).not.toContain(form);
  });
});

describe('apps/api logger survives network objects of node:http', () => {
  it('writes an unconnected Socket as its placeholder', async () => {
    const socket = new Socket();
    try {
      const { value } = await logValue(socket);
      expect(value).toBe('[Socket]');
    } finally {
      socket.destroy();
    }
  });

  it('writes an IncomingMessage as its placeholder', async () => {
    const socket = new Socket();
    try {
      const message = new IncomingMessage(socket);
      message.headers = { 'x-caller': HEADER_PHONE };
      const { line, value } = await logValue(message);
      expect(value).toBe('[IncomingMessage]');
      expect(line).not.toContain(HEADER_PHONE);
    } finally {
      socket.destroy();
    }
  });

  it('writes a ServerResponse as its placeholder', async () => {
    const socket = new Socket();
    try {
      const response = new ServerResponse(new IncomingMessage(socket));
      const { value } = await logValue(response);
      expect(value).toBe('[ServerResponse]');
    } finally {
      socket.destroy();
    }
  });

  it('writes one line without its headers when an IncomingMessage is the first argument', async () => {
    const socket = new Socket();
    let thrown: unknown;
    try {
      const message = new IncomingMessage(socket);
      message.headers = { 'x-caller': HEADER_PHONE };
      message.url = `/anruf?von=${encodeURIComponent(HEADER_PHONE)}`;
      const lines = await appLogLines((app) => {
        try {
          app.log.info(message, 'probe incoming message');
        } catch (error) {
          thrown = error;
        }
      });
      expect(thrown, 'der Logger hat geworfen').toBeUndefined();
      const written = lines.filter((line) => line.includes('probe incoming message'));
      expect(written).toHaveLength(1);
      const [line = ''] = written;
      expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
      for (const form of phoneForms(HEADER_PHONE)) expect(line).not.toContain(form);
      expect(line).not.toContain(encodeURIComponent(HEADER_PHONE));
    } finally {
      socket.destroy();
    }
  });
});

describe('apps/api logger survives hostile objects', () => {
  it('writes the line when a getter throws, without the text of the thrown error', async () => {
    const hostile = {
      order_id: 'order-ref-getter',
      get contact_phone(): string {
        throw new Error(`Getter wirft bei ${GETTER_PHONE}`);
      },
      get caller(): string {
        throw new Error(`Getter wirft bei ${GETTER_PHONE}`);
      },
    };
    const { line } = await logValue(hostile);

    expect(line).toContain('order-ref-getter');
    expect(line).not.toContain(GETTER_PHONE);
  });

  it('writes the line for a revoked proxy', async () => {
    const { proxy, revoke } = Proxy.revocable({ caller: PHONE }, {});
    revoke();
    const { line } = await logValue(proxy);

    expect(line).not.toContain(PHONE);
  });

  it('treats an object without prototype as plain data and redacts its fields', async () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare['order_id'] = 'order-ref-bare';
    bare['contact_phone'] = DEEP_PHONE;
    const { line } = await logValue({ holder: bare });

    expect(line).toContain('order-ref-bare');
    for (const form of phoneForms(DEEP_PHONE)) expect(line).not.toContain(form);
  });
});

describe('apps/api logger keeps cycles and shared references small', () => {
  it('writes a cycle as [circular]', async () => {
    const node: Record<string, unknown> = { order_id: 'order-ref-cycle' };
    node['self'] = node;
    const { value } = await logValue(node);

    expect(valueAt(value, 'order_id')).toBe('order-ref-cycle');
    expect(valueAt(value, 'self')).toBe('[circular]');
  });

  it('stays small and fast with 30 references to the same objects on every level and a cycle', async () => {
    const leaf: Record<string, unknown> = { order_id: 'order-ref-shared-leaf' };
    let root: Record<string, unknown> = leaf;
    for (let level = 0; level < 3; level += 1) {
      const child = root;
      root = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`r${index}`, child]));
    }
    leaf['back'] = root;

    const { line, cpuMs } = await logValue(root);

    expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
    // Grosszuegig: gemessen wird ein Aufblaehen um Groessenordnungen, nicht die Laufzeit einer Zeile.
    expect(cpuMs).toBeLessThan(2_000);
  });
});

describe('apps/api logger bounds depth, breadth and length', () => {
  it('writes 5000 nested levels as one small line with [truncated]', async () => {
    let nested: Record<string, unknown> = { order_id: 'order-ref-bottom' };
    for (let level = 0; level < 5_000; level += 1) nested = { next: nested };
    const { line } = await logValue(nested);

    expect(line).toContain('[truncated]');
    expect(line).not.toContain('order-ref-bottom');
  });

  it('shortens a wide list and names the rest with "more"', async () => {
    const items = Array.from({ length: 1_000 }, (_, index) => ({
      item_id: `item-ref-${String(index).padStart(4, '0')}`,
      quantity: 1,
    }));
    const { value } = await logValue(items);

    expect(Array.isArray(value)).toBe(true);
    if (!Array.isArray(value)) return;
    expect(value.length).toBeLessThanOrEqual(51);
    expect(valueAt(value, 0, 'item_id')).toBe('item-ref-0000');
    expect(JSON.stringify(value)).toContain('more');
  });

  it('shortens a wide object and names the rest with "more"', async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 1_000 }, (_, index) => [
        `k${String(index).padStart(4, '0')}`,
        `order-ref-${index}`,
      ]),
    );
    const { line } = await logValue(wide);

    expect(line).toContain('more');
    expect(line).not.toContain('k0999');
  });

  it('keeps a call with many small objects under the line limit', async () => {
    const rows = Array.from({ length: 50 }, (_, row) =>
      Object.fromEntries(
        Array.from({ length: 50 }, (_, column) => [`c${column}`, `row-${row}-col-${column}`]),
      ),
    );
    const { line } = await logValue(rows);

    expect(line).not.toContain('row-49-col-49');
  });

  it('shortens a long text value', async () => {
    const long = `Anfang ${'x'.repeat(100_000)}`;
    const { value } = await logValue(long);

    expect(typeof value).toBe('string');
    if (typeof value !== 'string') return;
    expect(value.startsWith('Anfang')).toBe(true);
    expect(value.length).toBeLessThan(1_000);
  });
});

describe('apps/api logger leaves the object of the caller untouched', () => {
  it('logs a deeply frozen object without throwing, unchanged and without its personal fields', async () => {
    const payload = deepFreeze({
      event: PROBE_EVENT,
      order_id: 'order-ref-frozen',
      contact_phone: FROZEN_PHONE,
      guest: { contact: { contact_phone: FROZEN_DEEP_PHONE } },
      items: [{ item_id: 'item-ref-frozen', note: 'Ohne Zwiebeln (erfunden)' }],
    });
    const before = structuredClone(payload);
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        app.log.info(payload, 'probe frozen');
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expect(payload).toEqual(before);
    const line = probeLine(lines);
    expect(line).toContain('order-ref-frozen');
    for (const phone of [FROZEN_PHONE, FROZEN_DEEP_PHONE]) {
      for (const form of phoneForms(phone)) expect(line).not.toContain(form);
    }
    expect(line).not.toContain('Ohne Zwiebeln');
  });
});

describe('apps/api logger writes a line even when the logged object cannot be read', () => {
  // Ohne lesbare Schluessel kann die Bereinigung nichts kopieren; statt eines Wurfs entsteht trotzdem eine
  // Zeile. Ihr Inhalt ist nicht festgelegt, nur dass es sie gibt.
  const unreadable = (): object => {
    const { proxy, revoke } = Proxy.revocable({ caller: PHONE }, {});
    revoke();
    return proxy;
  };
  const trapping = (): object =>
    new Proxy(
      { caller: PHONE },
      {
        ownKeys(): never {
          throw new Error(`Schluessel unlesbar bei ${PHONE}`);
        },
        get(): never {
          throw new Error(`Wert unlesbar bei ${PHONE}`);
        },
        getPrototypeOf(): never {
          throw new Error(`Prototyp unlesbar bei ${PHONE}`);
        },
      },
    );

  it.each([
    ['a revoked proxy', unreadable],
    ['a proxy whose traps throw', trapping],
  ] as const)('writes one line for %s as the first argument', async (_label, make) => {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        app.log.info(make(), 'probe unreadable');
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    const written = lines.filter((line) => line.includes('"level":30'));
    expect(written).toHaveLength(1);
    for (const form of phoneForms(PHONE)) expect(written.join('\n')).not.toContain(form);
  });
});

describe('apps/api logger stays cheap for a typical line', () => {
  it('writes a typical line in a few milliseconds on average over 2000 calls', async () => {
    const calls = 2_000;
    const typical = {
      event: PROBE_EVENT,
      tenant_id: 'tenant-ref-typical',
      order_id: 'order-ref-typical',
      device_id: 'device-ref-typical',
      order_number: 'B-4713',
      status: 'received',
      totals: { subtotal_cents: 1_590, delivery_fee_cents: 200, total_cents: 1_790 },
      items: [
        { item_id: 'item-ref-a', quantity: 2 },
        { item_id: 'item-ref-b', quantity: 1 },
      ],
    };
    let cpuMs = 0;
    const lines = await appLogLines((app) => {
      const before = process.threadCpuUsage();
      for (let call = 0; call < calls; call += 1) app.log.info(typical, 'probe typical');
      cpuMs = cpuMsSince(before);
    });

    expect(lines.filter((line) => line.includes('probe typical'))).toHaveLength(calls);
    // Ziel ist im Mittel unter 1 ms je Zeile; die Grenze von 5 ms laesst Raum fuer Schwankungen der Maschine,
    // auch in der CI. Geprueft wird der Mittelwert, nicht ein einzelner Aufruf.
    expect(cpuMs / calls).toBeLessThan(5);
  });
});

describe('apps/api logger survives keys named like fields of Object.prototype', () => {
  it.each(PROTOTYPE_NAMED_KEYS)(
    'writes one readable line for a top-level key %s',
    async (_label, make) => {
      let thrown: unknown;
      const lines = await appLogLines((app) => {
        try {
          app.log.info({ event: PROBE_EVENT, order_id: 'order-ref-proto', ...make() }, 'probe');
        } catch (error) {
          thrown = error;
        }
      });

      expect(thrown, 'der Logger hat geworfen').toBeUndefined();
      for (const line of lines) expect(() => parseLine(line)).not.toThrow();
      expect(probeLine(lines)).toContain('order-ref-proto');
    },
  );
});

describe('apps/api logger bounds the message text and the error stack', () => {
  const huge = 'm'.repeat(5_000_000);

  // Genau eine Zeile der Stufe, ohne Wurf, unter der Zeilengrenze.
  async function onlyLine(level: number, write: (app: FastifyInstance) => void): Promise<string> {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        write(app);
      } catch (error) {
        thrown = error;
      }
    });
    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    const written = lines.filter((line) => line.includes(`"level":${level}`));
    expect(written).toHaveLength(1);
    const [line = ''] = written;
    expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
    return line;
  }

  it('keeps a line with a message of 5 million characters beside an object small', async () => {
    await onlyLine(30, (app) => app.log.info({ event: PROBE_EVENT }, huge));
  });

  it('keeps a line with a message of 5 million characters as the only argument small', async () => {
    await onlyLine(30, (app) => app.log.info(huge));
  });

  it('keeps a line with an error of 200 000 program frames small', async () => {
    const err = new Error('Absturz (erfunden)');
    err.stack = [
      'Error: Absturz (erfunden)',
      ...Array.from({ length: 200_000 }, (_, frame) => `    at step${frame} (datei.ts:${frame}:1)`),
    ].join('\n');
    await onlyLine(50, (app) => app.log.error({ event: PROBE_EVENT, err }, 'probe stack'));
  });

  it.each([
    ['control characters', '\u0001'],
    ['CJK characters', '\u6f22'],
  ])('keeps 50 values of 500 %s under the line limit in UTF-8 bytes', async (_label, char) => {
    const texts = Object.fromEntries(
      Array.from({ length: 50 }, (_, index) => [`v${index}`, char.repeat(500)]),
    );
    await onlyLine(30, (app) => app.log.info({ event: PROBE_EVENT, texts }, 'probe wide text'));
  });
});

// Personenfelder einer Zeile, die alle zu `[redacted]` werden.
function redactedRow(index: number): Record<string, string> {
  return {
    contact_name: `Name ${index} (erfunden)`,
    contact_phone: `+49 30 23125 ${String(index).padStart(3, '0')}`,
    delivery_street: `Strasse ${index} (erfunden)`,
    delivery_house_number: `${index}a`,
    delivery_postal_code: '99999',
    delivery_city_district: `Ortsteil ${index} (erfunden)`,
    delivery_floor: `Etage ${index} (erfunden)`,
    driver_hint: `Hinweis ${index} (erfunden)`,
  };
}

function grid<T>(make: () => T): T[][] {
  return Array.from({ length: 50 }, () => Array.from({ length: 50 }, make));
}

describe('apps/api logger keeps every line under 16 KB and valid JSON', () => {
  const date = new Date('2026-01-01T00:00:00Z');
  const nullRow = new Array<null>(50).fill(null);
  const nullGrid = new Array<null[]>(50).fill(nullRow);
  it.each([
    [
      '50 lists of the same 50 dates',
      () => ({ v: new Array<Date[]>(50).fill(new Array<Date>(50).fill(date)) }),
    ],
    ['three nested lists full of null', () => ({ v: new Array<null[][]>(50).fill(nullGrid) })],
    ['50 by 50 large numbers', () => ({ v: grid(() => Number.MAX_SAFE_INTEGER) })],
    ['50 by 50 maps', () => ({ v: grid(() => new Map()) })],
    [
      '50 rows of 8 redacted personal fields',
      () => ({ rows: Array.from({ length: 50 }, (_, index) => redactedRow(index)) }),
    ],
  ] as const)('writes %s as one bounded line that keeps the event', async (_label, make) => {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        app.log.info({ event: PROBE_EVENT, ...make() }, 'probe bound');
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    probeLine(lines);
  });
});

describe('apps/api logger keeps the fields pino writes itself', () => {
  it('writes the level of pino once, not the level of the object', async () => {
    const lines = await appLogLines((app) => {
      app.log.error({ event: PROBE_EVENT, level: 30 }, 'probe level');
    });
    const line = probeLine(lines);

    expect(keyCount(line, 'level')).toBe(1);
    expect(parseLine(line)['level']).toBe(50);
  });

  it('writes the time of pino once, not the time of the object', async () => {
    const lines = await appLogLines((app) => {
      app.log.info({ event: PROBE_EVENT, time: 1 }, 'probe time');
    });
    const line = probeLine(lines);

    expect(keyCount(line, 'time')).toBe(1);
    expect(parseLine(line)['time']).toBeGreaterThan(1_000_000_000_000);
  });

  it('writes time, pid, hostname and reqId of a binding at most once', async () => {
    const lines = await appLogLines((app) => {
      app.log
        .child({ time: 1, pid: 2, hostname: 'rechner-erfunden', reqId: 'req-erfunden' })
        .info({ event: PROBE_EVENT }, 'probe reserved');
    });
    const line = probeLine(lines);

    for (const key of ['time', 'pid', 'hostname', 'reqId'])
      expect(keyCount(line, key)).toBeLessThanOrEqual(1);
    expect(parseLine(line)['time']).toBeGreaterThan(1_000_000_000_000);
  });
});

describe('apps/api logger falls back when the log target throws', () => {
  it('writes a replacement line with the event when the target throws once', async () => {
    const lines: string[] = [];
    let failing = false;
    let thrown: unknown;
    await appLogTo(
      (line) => {
        if (failing) {
          failing = false;
          throw new Error('Ziel voruebergehend gestoert');
        }
        lines.push(line);
      },
      (app) => {
        failing = true;
        try {
          app.log.info({ event: PROBE_EVENT, order_id: 'order-ref-target' }, 'probe target');
        } catch (error) {
          thrown = error;
        }
        failing = false;
      },
    );

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    expect(parseLine(probeLine(lines))['event']).toBe(PROBE_EVENT);
  });

  it('raises a process warning and does not throw when every write fails', async () => {
    const warnings: Error[] = [];
    const onWarning = (warning: Error): void => {
      warnings.push(warning);
    };
    process.on('warning', onWarning);
    let failing = false;
    let thrown: unknown;
    try {
      await appLogTo(
        () => {
          if (failing) throw new Error('Ziel dauerhaft gestoert');
        },
        (app) => {
          failing = true;
          try {
            app.log.info({ event: PROBE_EVENT }, 'probe target');
          } catch (error) {
            thrown = error;
          }
          failing = false;
        },
      );
      // Node meldet Warnungen erst im naechsten Durchlauf der Ereignisschleife.
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('warning', onWarning);
    }

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe('apps/api logger keeps the fields of an object that looks like a request', () => {
  it('keeps event and order_id beside method, headers and socket', async () => {
    const lines = await appLogLines((app) => {
      app.log.info(
        {
          event: PROBE_EVENT,
          method: 'GET',
          headers: {},
          socket: 1,
          order_id: 'order-ref-lookalike',
        },
        'probe lookalike',
      );
    });
    const parsed = parseLine(probeLine(lines));

    expect(parsed['order_id']).toBe('order-ref-lookalike');
    expect(parsed).not.toHaveProperty('req');
  });
});

// Breitengrenze je Objekt in der Bereinigung; dahinter steht nur noch der Platzhalter mit der Restzahl.
const MAX_ENTRIES_PER_OBJECT = 50;
// Spielraum fuer einen Wert mehr, falls die Bereinigung die Grenze anders zaehlt; alle Werte zu lesen faellt
// trotzdem auf.
const READ_RESERVE = 5;

// Ein breites Objekt, dessen Werte melden, sobald die Bereinigung sie untersucht. Gezaehlt wird ueber die Falle
// `getPrototypeOf`, weil jede Untersuchung eines Objektwerts nach dem Prototyp fragt; Getter taugen dafuer
// nicht, weil die Bereinigung sie nie ausfuehrt.
function wideObjectCountingInspections(width: number): {
  readonly wide: Record<string, object>;
  readonly inspected: ReadonlySet<string>;
} {
  const inspected = new Set<string>();
  const wide: Record<string, object> = {};
  for (let index = 0; index < width; index += 1) {
    const key = `k${index}`;
    wide[key] = new Proxy(
      {},
      {
        getPrototypeOf(target) {
          inspected.add(key);
          return Reflect.getPrototypeOf(target);
        },
      },
    );
  }
  return { wide, inspected };
}

describe('apps/api logger reads only a bounded number of values from a very wide object', () => {
  it('inspects at most the width limit of values from an object with ten thousand keys', async () => {
    const { wide, inspected } = wideObjectCountingInspections(10_000);

    const lines = await appLogLines((app) => {
      app.log.info({ event: PROBE_EVENT, wide }, 'probe wide');
    });

    expectBoundedLines(lines);
    expect(parseLine(probeLine(lines))['event']).toBe(PROBE_EVENT);
    expect(inspected.has('k0')).toBe(true);
    expect(inspected.size).toBeLessThanOrEqual(MAX_ENTRIES_PER_OBJECT + READ_RESERVE);
  });

  it('writes an object with one million keys as one line with the width limit and a placeholder', async () => {
    const huge: Record<string, number> = {};
    for (let index = 0; index < 1_000_000; index += 1) huge[`k${index}`] = index;

    const lines = await appLogLines((app) => {
      app.log.info({ event: PROBE_EVENT, huge }, 'probe huge');
    });

    expectBoundedLines(lines);
    const parsed = parseLine(probeLine(lines));
    expect(parsed['event']).toBe(PROBE_EVENT);
    const written = valueAt(parsed, 'huge');
    if (typeof written !== 'object' || written === null) {
      throw new Error('huge fehlt in der Zeile oder ist kein Objekt');
    }
    expect(Object.keys(written).length).toBeLessThanOrEqual(MAX_ENTRIES_PER_OBJECT + 1);
  });
});

// 50 verschiedene kurze Feldnamen, die alle geschwaerzt werden (Endung `url`): `aurl` … `zurl`, `Aurl` … `Xurl`.
const SHORT_REDACTED_KEYS = Array.from(
  { length: 50 },
  (_, index) => `${String.fromCharCode(index < 26 ? 97 + index : 39 + index)}url`,
);

// 40 Gruppen zu je 50 geschwaerzten Feldern. Die Namen sind kurz, jeder Platzhalter `[redacted]` ist laenger
// als sein Name; ungekuerzt laege die Zeile weit ueber 16 KB.
function manyRedactedFields(): Record<string, Record<string, string>> {
  const group = (): Record<string, string> =>
    Object.fromEntries(SHORT_REDACTED_KEYS.map((key) => [key, 'https://beispiel.invalid/a']));
  return Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`g${index}`, group()]));
}

// Der Platzhalter einer geschwaerzten Stelle steht in der Zeile wie jeder andere Wert; die Bereinigung kuerzt
// deshalb rechtzeitig, und die Zeile bleibt eine normale Zeile statt der Ersatzzeile fuer zu lange Zeilen.
describe('apps/api logger counts redacted values against the size of a line', () => {
  it('writes many redacted fields as a normal line that keeps the event', async () => {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        app.log.info({ event: PROBE_EVENT, ...manyRedactedFields() }, 'probe redacted');
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    expect(lines.some((line) => line.includes('"log_line_too_long"'))).toBe(false);
    const parsed = parseLine(probeLine(lines));
    expect(parsed['event']).toBe(PROBE_EVENT);
    expect(valueAt(parsed, 'g0', 'aurl')).toBe('[redacted]');
    expect(JSON.stringify(parsed)).not.toContain('beispiel.invalid');
  });
});

// Ein Formatparameter, dessen eigener Schluessel `toString` kein Funktionswert ist, laesst sich nicht in Text
// umwandeln. Die Zeile bleibt trotzdem die normale Zeile mit ihrem Ereignis.
describe('apps/api logger writes format arguments that carry their own toString key', () => {
  it.each([
    ['%s', { toString: 'x' }],
    ['%d', { toString: 'x' }],
    ['%i', { toString: 'x' }],
    ['%s', [{ toString: 'x' }]],
  ] as const)('writes a normal line for a %s with %j', async (format, param) => {
    let thrown: unknown;
    const lines = await appLogLines((app) => {
      try {
        app.log.info({ event: PROBE_EVENT }, `a ${format}`, param);
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown, 'der Logger hat geworfen').toBeUndefined();
    expectBoundedLines(lines);
    const parsed = parseLine(probeLine(lines));
    expect(parsed['event']).toBe(PROBE_EVENT);
    expect(parsed).not.toHaveProperty('log_write_failed');
    expect(parsed['msg']).toEqual(expect.stringMatching(/^a /));
  });
});
