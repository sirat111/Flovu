import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { entryLine, registerObjectName, type RegisterEntry } from '../src/register/entry.ts';
import {
  type FloorState,
  registerPusher,
  type RegisterPutInput,
  type RegisterSource,
} from '../src/register/push.ts';
import { jsonLog } from '../src/log.ts';
import type { PutResult } from '../src/storage/storage.ts';

// Schieber des Löschregisters (ADR 0066 Abschnitt 7): Jede Minute legt er jeden neuen Eintrag aus
// `deletion_log` als eigenes, verschlüsseltes Objekt am zweiten Ort ab — nur mit dem Anlegen-Zugang, ohne zu lesen.
//
// Die Nummern vergibt die Datenbank beim Schreiben, fertig wird eine Löschung erst beim Commit: Eine kleinere Nummer
// kann nach einer größeren sichtbar werden. Ein reiner Höchststand verlöre sie. Der Schieber liest deshalb ab einem
// Boden, der erst über einen Eintrag hinweggeht, wenn er abgelegt ist und keine Transaktion mehr läuft, die eine
// kleinere Nummer halten könnte (Schnappschuss der Datenbank: `xmin` ist über das `xmax` von damals gestiegen) — und
// frühestens zwei Minuten, nachdem er ihn zum ersten Mal sah. Den Boden merkt er sich in einer Datei im
// Sicherungsordner; passt sie nach einem Rückspielen nicht mehr zur Datenbank, beginnt er von vorn. Doppeltes Ablegen
// lehnt der Speicher ab (412) und zählt als „schon da“. Stau meldet er an den Wächter.

const T0 = new Date('2026-11-20T10:00:00.000Z');
const LOCK_SECONDS = 14 * 86_400;
const ALARM_SECONDS = 15 * 60;
const TENANT = '7e57e57e-0000-4000-8000-0000000000a1';

function entry(
  seq: number,
  target = `7e57e57e-0000-4000-8000-${String(seq).padStart(12, '0')}`,
): RegisterEntry {
  return {
    seq: String(seq),
    tenant_id: TENANT,
    target_kind: 'order_details',
    target_id: target,
    occurred_at: '2026-11-20T09:59:00.000Z',
  };
}

// Verschlüsseln als Attrappe: erkennbar anders als der Klartext, aber eindeutig zurückzuführen.
const fakeCipher = (plain: Buffer): Buffer => Buffer.from(`AGE[${plain.toString('base64')}]`);

type World = {
  rows: RegisterEntry[];
  snapshot: { xmin: bigint; xmax: bigint };
  now: Date;
  puts: RegisterPutInput[];
  stored: Set<string>;
  putAnswer: (input: RegisterPutInput) => PutResult;
  encryptFails: boolean;
  sourceFails: boolean;
  afterCalls: string[];
  state: FloorState | 'missing' | 'invalid';
  stateWrites: FloorState[];
  stateWriteFails: boolean;
  heartbeats: ('ok' | 'failed')[];
  logs: string[];
  closes: number;
  // Läuft einmal direkt nach dem nächsten Lesen: eine Transaktion, die mitten im Lauf fertig wird.
  afterRead: (() => void) | undefined;
};

function world(overrides: Partial<World> = {}): World {
  return {
    rows: [],
    snapshot: { xmin: 100n, xmax: 100n },
    now: T0,
    puts: [],
    stored: new Set(),
    putAnswer: () => ({ ok: true }),
    encryptFails: false,
    sourceFails: false,
    afterCalls: [],
    state: 'missing',
    stateWrites: [],
    stateWriteFails: false,
    heartbeats: [],
    logs: [],
    closes: 0,
    afterRead: undefined,
    ...overrides,
  };
}

function pusherFor(w: World) {
  const source: RegisterSource = {
    after: async (seq, limit) => {
      w.afterCalls.push(seq);
      const rows = w.rows
        .filter((row) => BigInt(row.seq) > BigInt(seq))
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1))
        .slice(0, limit);
      const hook = w.afterRead;
      w.afterRead = undefined;
      hook?.();
      return rows;
    },
    entryAt: async (seq) => w.rows.find((row) => row.seq === seq),
    snapshot: async () => ({ ...w.snapshot }),
    close: async () => {
      w.closes += 1;
    },
  };
  return registerPusher({
    now: () => w.now,
    openSource: async () => {
      if (w.sourceFails) throw new Error('connect ECONNREFUSED db:5432 password=geheim');
      return source;
    },
    encrypt: async (plain) => (w.encryptFails ? undefined : fakeCipher(plain)),
    storage: {
      put: async (input) => {
        w.puts.push(input);
        if (w.stored.has(input.name)) return { ok: false, reason: 'exists' };
        const answer = w.putAnswer(input);
        if (answer.ok) w.stored.add(input.name);
        return answer;
      },
    },
    state: {
      read: async () => w.state,
      write: async (state) => {
        if (w.stateWriteFails) throw new Error('EACCES /backups/deletion-register.state');
        w.stateWrites.push(state);
        w.state = state;
      },
    },
    heartbeat: {
      ok: async () => {
        w.heartbeats.push('ok');
      },
      failed: async () => {
        w.heartbeats.push('failed');
      },
    },
    log: jsonLog(
      (line) => w.logs.push(line),
      () => w.now,
    ),
    lockSeconds: LOCK_SECONDS,
    alarmSeconds: ALARM_SECONDS,
  });
}

const minutes = (w: World, n: number): void => {
  w.now = new Date(w.now.getTime() + n * 60_000);
};
const pushedSeqs = (w: World): number[] => w.puts.map((p) => Number(p.name.slice(0, 19)));
const logEvents = (w: World): string[] => w.logs.map((l) => String(JSON.parse(l).event));

describe('register pusher', () => {
  it('puts every new entry as its own encrypted object that the server may only create', async () => {
    const w = world({ rows: [entry(1), entry(2)] });
    await pusherFor(w).tick();

    expect(w.puts.map((p) => p.name)).toEqual([
      registerObjectName(entry(1)),
      registerObjectName(entry(2)),
    ]);
    for (const [index, put] of w.puts.entries()) {
      const plain = Buffer.from(`${entryLine(entry(index + 1))}\n`);
      expect(put.body).toEqual(fakeCipher(plain));
      expect(put.body.includes(plain)).toBe(false);
      expect(put.sha256Base64).toBe(createHash('sha256').update(put.body).digest('base64'));
      expect(put.retainUntil).toEqual(new Date(T0.getTime() + LOCK_SECONDS * 1000));
    }
    expect(w.heartbeats).toEqual(['ok']);
    expect(w.closes).toBe(1);
  });

  it('puts an entry only once while it runs', async () => {
    const w = world({ rows: [entry(1)] });
    const pusher = pusherFor(w);
    await pusher.tick();
    minutes(w, 1);
    await pusher.tick();
    expect(pushedSeqs(w)).toEqual([1]);
  });

  it('never loses an entry whose transaction commits after one with a higher number', async () => {
    // Nummer 5 ist vergeben, ihre Transaktion läuft noch (xmin 100 < xmax 110); 6 ist schon fertig.
    const w = world({ rows: [entry(6)], snapshot: { xmin: 100n, xmax: 110n } });
    const pusher = pusherFor(w);
    await pusher.tick();
    expect(pushedSeqs(w)).toEqual([6]);

    // Lange danach: Der Boden darf nicht über 6 gehen, solange die Transaktion von damals laufen könnte.
    minutes(w, 30);
    await pusher.tick();
    expect(w.stateWrites).toEqual([]);

    // Jetzt wird 5 fertig.
    w.rows.push(entry(5));
    w.snapshot = { xmin: 120n, xmax: 120n };
    minutes(w, 1);
    await pusher.tick();
    expect(pushedSeqs(w)).toEqual([6, 5]);
    expect(w.afterCalls.every((seq) => seq === '0')).toBe(true);
  });

  it('never loses an entry whose transaction commits between reading and the snapshot of the same run', async () => {
    const w = world({ rows: [entry(6)], snapshot: { xmin: 100n, xmax: 110n } });
    const pusher = pusherFor(w);
    await pusher.tick();
    minutes(w, 30);
    // Mitten im nächsten Lauf, gleich nach dem Lesen: Nummer 5 wird fertig, das xmin steigt.
    w.afterRead = () => {
      w.rows.push(entry(5));
      w.snapshot = { xmin: 120n, xmax: 120n };
    };
    await pusher.tick();
    minutes(w, 1);
    await pusher.tick();
    minutes(w, 3);
    await pusher.tick();
    expect(pushedSeqs(w).sort((a, b) => a - b)).toEqual([5, 6]);
  });

  it('moves the floor only past entries it put and that no running transaction can still precede', async () => {
    const w = world({ rows: [entry(1), entry(2)], snapshot: { xmin: 100n, xmax: 100n } });
    const pusher = pusherFor(w);
    await pusher.tick();
    // Zu früh: Erst nach zwei Minuten seit dem ersten Sehen.
    expect(w.stateWrites).toEqual([]);

    minutes(w, 2);
    await pusher.tick();
    expect(w.stateWrites).toEqual([{ seq: '2', name: registerObjectName(entry(2)) }]);

    w.rows.push(entry(3));
    minutes(w, 1);
    await pusher.tick();
    expect(w.afterCalls.at(-1)).toBe('2');
    expect(pushedSeqs(w)).toEqual([1, 2, 3]);
  });

  it('keeps the floor below an entry it could not put, and puts it on a later run', async () => {
    let refuse = true;
    const w = world({
      rows: [entry(1), entry(2)],
      putAnswer: (input) =>
        refuse && input.name === registerObjectName(entry(1))
          ? { ok: false, reason: 'unreachable' }
          : { ok: true },
    });
    const pusher = pusherFor(w);
    await pusher.tick();
    // Nach dem ersten Fehler hört der Lauf auf: kein Hämmern auf einen kranken Speicher.
    expect(pushedSeqs(w)).toEqual([1]);
    expect(logEvents(w)).toContain('register_upload_failed');

    minutes(w, 5);
    await pusher.tick();
    expect(w.stateWrites).toEqual([]);

    refuse = false;
    minutes(w, 1);
    await pusher.tick();
    minutes(w, 3);
    await pusher.tick();
    expect(w.stored.has(registerObjectName(entry(1)))).toBe(true);
    expect(w.stored.has(registerObjectName(entry(2)))).toBe(true);
    expect(w.stateWrites.at(-1)).toEqual({ seq: '2', name: registerObjectName(entry(2)) });
  });

  it('counts “already there” as put, so a restarted container repeats without harm', async () => {
    const w = world({ rows: [entry(1), entry(2)] });
    w.stored.add(registerObjectName(entry(1)));
    w.stored.add(registerObjectName(entry(2)));
    const pusher = pusherFor(w);
    await pusher.tick();
    minutes(w, 2);
    await pusher.tick();
    expect(w.stateWrites.at(-1)).toEqual({ seq: '2', name: registerObjectName(entry(2)) });
    expect(logEvents(w)).not.toContain('register_upload_failed');
    expect(w.heartbeats).toEqual(['ok', 'ok']);
  });

  it('continues after the remembered floor when it still matches the database', async () => {
    const w = world({
      rows: [entry(1), entry(2), entry(3)],
      state: { seq: '2', name: registerObjectName(entry(2)) },
    });
    await pusherFor(w).tick();
    expect(w.afterCalls).toEqual(['2']);
    expect(pushedSeqs(w)).toEqual([3]);
  });

  it('starts again from the first entry when the remembered floor no longer matches, as after a restore', async () => {
    // Zurückgespielt: Nummer 2 gehört jetzt zu einem anderen Ziel, und 3 fehlt.
    const w = world({
      rows: [entry(1), entry(2, '7e57e57e-0000-4000-8000-00000000ffff')],
      state: { seq: '2', name: registerObjectName(entry(2)) },
    });
    await pusherFor(w).tick();
    expect(logEvents(w)).toContain('register_floor_reset');
    expect(w.afterCalls).toEqual(['0']);
    expect(pushedSeqs(w)).toEqual([1, 2]);
    // Der neue Eintrag mit alter Nummer bekommt einen neuen Namen.
    expect(w.puts[1]?.name).not.toBe(registerObjectName(entry(2)));
  });

  it('starts from the first entry when the remembered floor is gone from the database', async () => {
    const w = world({ rows: [entry(1)], state: { seq: '9', name: registerObjectName(entry(9)) } });
    await pusherFor(w).tick();
    expect(logEvents(w)).toContain('register_floor_reset');
    expect(pushedSeqs(w)).toEqual([1]);
  });

  it('starts from the first entry when the state file is unreadable', async () => {
    const w = world({ rows: [entry(1)], state: 'invalid' });
    await pusherFor(w).tick();
    expect(logEvents(w)).toContain('register_state_invalid');
    expect(w.afterCalls).toEqual(['0']);
    expect(pushedSeqs(w)).toEqual([1]);
  });

  it('works on from memory when the floor cannot be written', async () => {
    const w = world({ rows: [entry(1)], stateWriteFails: true });
    const pusher = pusherFor(w);
    await pusher.tick();
    minutes(w, 2);
    await pusher.tick();
    expect(logEvents(w)).toContain('register_state_write_failed');
    w.rows.push(entry(2));
    minutes(w, 1);
    await pusher.tick();
    expect(w.afterCalls.at(-1)).toBe('1');
    expect(pushedSeqs(w)).toEqual([1, 2]);
    expect(w.logs.join('\n')).not.toContain('EACCES');
  });

  it('reads many entries page by page', async () => {
    const w = world({ rows: Array.from({ length: 2500 }, (_, i) => entry(i + 1)) });
    await pusherFor(w).tick();
    expect(w.afterCalls).toEqual(['0', '1000', '2000']);
    expect(w.puts).toHaveLength(2500);
  });

  it('reports to the watcher once an entry has waited longer than the threshold, and recovers', async () => {
    let refuse = true;
    const w = world({
      rows: [entry(1)],
      putAnswer: () => (refuse ? { ok: false, reason: 'denied' } : { ok: true }),
    });
    const pusher = pusherFor(w);
    await pusher.tick();
    minutes(w, 10);
    await pusher.tick();
    // Unter der Schwelle: keine Meldung — „lebt“ gibt es nur, wenn alles abgelegt ist. Bleibt sie aus, alarmiert der
    // Wächter von selbst, auch wenn der Container zwischendurch neu startet und seine Uhr verliert.
    expect(w.heartbeats).toEqual([]);
    minutes(w, 6);
    await pusher.tick();
    expect(w.heartbeats.at(-1)).toBe('failed');
    expect(logEvents(w)).toContain('register_stalled');

    refuse = false;
    minutes(w, 1);
    await pusher.tick();
    expect(w.heartbeats.at(-1)).toBe('ok');
  });

  it('reports to the watcher when the database stays unreachable, without the error text', async () => {
    const w = world({ sourceFails: true });
    const pusher = pusherFor(w);
    await pusher.tick();
    expect(w.heartbeats).toEqual([]);
    minutes(w, 16);
    await pusher.tick();
    expect(w.heartbeats.at(-1)).toBe('failed');
    expect(logEvents(w)).toContain('register_source_unreachable');
    expect(w.logs.join('\n')).not.toContain('geheim');
  });

  it('treats a failed encryption like a failed upload', async () => {
    const w = world({ rows: [entry(1), entry(2)], encryptFails: true });
    await pusherFor(w).tick();
    expect(w.puts).toEqual([]);
    expect(logEvents(w)).toContain('register_encrypt_failed');
  });

  it('says nothing to the watcher after a restart until everything is put, so a restart loop cannot hide a stall', async () => {
    const w = world({ rows: [entry(1)], putAnswer: () => ({ ok: false, reason: 'unreachable' }) });
    for (let restart = 0; restart < 5; restart += 1) {
      await pusherFor(w).tick();
      minutes(w, 5);
    }
    expect(w.heartbeats).toEqual([]);
  });

  it('logs numbers and counts, never an ID of a restaurant, customer or order', async () => {
    const w = world({
      rows: [entry(1), entry(2)],
      putAnswer: () => ({ ok: false, reason: 'unknown' }),
    });
    await pusherFor(w).tick();
    const text = w.logs.join('\n');
    expect(text).not.toContain(TENANT);
    expect(text).not.toContain(entry(1).target_id);
  });
});
