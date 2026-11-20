// Schieber des Löschregisters (ADR 0066 Abschnitt 7): Jede Minute legt er jeden neuen Eintrag aus
// `deletion_log` als eigenes, mit `age` verschlossenes Objekt am zweiten Ort ab. Er liest mit der nur lesenden Rolle
// und legt mit dem Anlegen-Zugang ab; nachsehen, was dort schon liegt, kann und muss er nicht.
//
// Ohne Verlust trotz Reihenfolge: Die Nummer (`seq`) vergibt die Datenbank beim Schreiben, sichtbar wird ein Eintrag
// erst beim Commit. Eine kleinere Nummer kann nach einer größeren erscheinen; ein Höchststand übersähe sie. Deshalb
// liest der Schieber ab einem Boden und schiebt den Boden erst über einen Eintrag, wenn
//   - er und alle kleineren, die zu sehen sind, abgelegt sind,
//   - keine Transaktion mehr laufen kann, die eine kleinere Nummer hält: Wer eine Nummer vor diesem Eintrag zog, hatte
//     schon eine Transaktionsnummer unter dem `xmax`, das der Schieber beim ersten Sehen festhielt; lag das `xmin` der
//     Datenbank schon vor dem Lesen dieses Laufs darüber, war jede solche Transaktion beendet und ihr Eintrag gelesen
//     (die Kern-Löschfunktion löscht immer vor dem Eintrag, hat also schon eine Transaktionsnummer), und
//   - er seit mindestens zwei Minuten zu sehen ist (Polster, falls ein künftiger Schreiber das nicht mehr einhält).
// Was über dem Boden liegt, liest jeder Lauf erneut; was schon abgelegt ist, merkt er sich im Arbeitsspeicher. Nach
// einem Neustart legt er den Rest über dem Boden noch einmal ab — der Speicher lehnt das als „gibt es schon“ ab (412),
// das zählt als abgelegt.
//
// Der Boden steht in einer Datei im Sicherungsordner. Nach einem Rückspielen beginnen die Nummern wieder früher: Passt
// der gemerkte Boden nicht mehr zu dem Eintrag mit seiner Nummer, beginnt der Schieber von vorn. Fehlt die Datei oder
// ist sie kaputt, ebenso — das kostet nur Anfragen, nie einen Eintrag.
//
// Stau: Nach einem Lauf, der alles abgelegt hat, meldet er „lebt“ an den Wächter. Sind seit dem letzten solchen Lauf
// mehr als `alarmSeconds` vergangen, meldet er „gescheitert“; dazwischen nichts. Bleibt „lebt“ aus, alarmiert der
// Wächter von selbst (ADR 0060).
import { createHash } from 'node:crypto';
import type { Heartbeat } from '../heartbeat.ts';
import type { Log } from '../log.ts';
import type { PutResult } from '../storage/storage.ts';
import { entryLine, registerObjectName, type RegisterEntry } from './entry.ts';

export type RegisterSnapshot = { xmin: bigint; xmax: bigint };
export type RegisterSource = {
  /** Einträge mit größerer Nummer, aufsteigend, höchstens `limit`. */
  after(seq: string, limit: number): Promise<RegisterEntry[]>;
  entryAt(seq: string): Promise<RegisterEntry | undefined>;
  /** Transaktions-Schnappschuss der Datenbank jetzt: ältester laufender und nächster Stand. */
  snapshot(): Promise<RegisterSnapshot>;
  close(): Promise<void>;
};
export type RegisterPutInput = {
  name: string;
  body: Buffer;
  sha256Base64: string;
  retainUntil: Date;
};
export type RegisterStorage = { put(input: RegisterPutInput): Promise<PutResult> };
/** Boden: Nummer und Objektname des Eintrags, bis zu dem alles abgelegt ist; `0` heißt „von vorn“. */
export type FloorState = { seq: string; name: string };
export type RegisterStateStore = {
  read(): Promise<FloorState | 'missing' | 'invalid'>;
  write(state: FloorState): Promise<void>;
};
export type RegisterPusherDeps = {
  now: () => Date;
  openSource: () => Promise<RegisterSource>;
  /** Verschließt eine Zeile; `undefined`, wenn das Werkzeug scheiterte. */
  encrypt: (plain: Buffer) => Promise<Buffer | undefined>;
  storage: RegisterStorage;
  state: RegisterStateStore;
  heartbeat: Heartbeat;
  log: Log;
  /** Sperre gegen Löschen am zweiten Ort, wie bei den Sicherungen. */
  lockSeconds: number;
  alarmSeconds: number;
};
export type TickOutcome = { ok: boolean; put: number; pending: number; floor: string };
export type RegisterPusher = { tick(): Promise<TickOutcome> };

const PAGE = 1000;
const SETTLE_MS = 120_000;
const ZERO: FloorState = { seq: '0', name: '' };

type Known = {
  readonly entry: RegisterEntry;
  readonly seq: bigint;
  readonly name: string;
  firstSeenMs: number;
  seenXmax: bigint;
  put: boolean;
};

export function registerPusher(deps: RegisterPusherDeps): RegisterPusher {
  let floor: FloorState | undefined;
  const known = new Map<string, Known>();
  let lastCleanMs = deps.now().getTime();

  async function loadFloor(): Promise<FloorState> {
    const stored = await deps.state.read().catch(() => 'invalid' as const);
    if (stored === 'invalid') {
      deps.log('register_state_invalid');
      return ZERO;
    }
    return stored === 'missing' ? ZERO : stored;
  }

  // Passt der Boden nicht mehr zur Datenbank (zurückgespielt), von vorn.
  async function checkFloor(source: RegisterSource): Promise<void> {
    if (floor === undefined || floor.seq === ZERO.seq) return;
    const at = await source.entryAt(floor.seq);
    if (at !== undefined && registerObjectName(at) === floor.name) return;
    deps.log('register_floor_reset', { seq: floor.seq });
    floor = ZERO;
    known.clear();
  }

  async function readAbove(source: RegisterSource, nowMs: number): Promise<Known[]> {
    const seen: Known[] = [];
    const fresh: Known[] = [];
    let cursor = floor?.seq ?? ZERO.seq;
    for (;;) {
      const rows = await source.after(cursor, PAGE);
      for (const row of rows) {
        const name = registerObjectName(row);
        let item = known.get(name);
        if (item === undefined) {
          item = {
            entry: row,
            seq: BigInt(row.seq),
            name,
            firstSeenMs: nowMs,
            seenXmax: 0n,
            put: false,
          };
          known.set(name, item);
          fresh.push(item);
        }
        seen.push(item);
        cursor = row.seq;
      }
      if (rows.length < PAGE) break;
    }
    // Erst nach dem Lesen: Jede Transaktion, die eine kleinere Nummer zog, hat eine Transaktionsnummer darunter.
    const { xmax } = await source.snapshot();
    for (const item of fresh) item.seenXmax = xmax;
    return seen.sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
  }

  async function putOne(item: Known, now: Date): Promise<'put' | 'exists' | 'failed'> {
    const body = await deps.encrypt(Buffer.from(`${entryLine(item.entry)}\n`));
    if (body === undefined) {
      deps.log('register_encrypt_failed', { seq: item.entry.seq });
      return 'failed';
    }
    const result = await deps.storage
      .put({
        name: item.name,
        body,
        sha256Base64: createHash('sha256').update(body).digest('base64'),
        retainUntil: new Date(now.getTime() + deps.lockSeconds * 1000),
      })
      .catch((): PutResult => ({ ok: false, reason: 'unknown' }));
    if (result.ok) return 'put';
    // Derselbe Name heißt derselbe Eintrag: schon da, nichts verloren.
    if (result.reason === 'exists') return 'exists';
    deps.log('register_upload_failed', { reason: result.reason, seq: item.entry.seq });
    return 'failed';
  }

  async function advanceFloor(seen: readonly Known[], xmin: bigint, nowMs: number): Promise<void> {
    let candidate: Known | undefined;
    for (const item of seen) {
      if (!item.put) break;
      if (xmin >= item.seenXmax && nowMs - item.firstSeenMs >= SETTLE_MS) candidate = item;
    }
    if (candidate === undefined || floor === undefined || candidate.seq <= BigInt(floor.seq))
      return;
    const next = { seq: candidate.entry.seq, name: candidate.name };
    floor = next;
    for (const [name, item] of known) if (item.seq <= candidate.seq) known.delete(name);
    try {
      await deps.state.write(next);
    } catch {
      // Der Systemfehler nennt den Pfad; der Boden bleibt im Arbeitsspeicher und wird beim nächsten Mal geschrieben.
      deps.log('register_state_write_failed');
    }
  }

  async function work(source: RegisterSource, now: Date): Promise<{ ok: boolean; put: number }> {
    const nowMs = now.getTime();
    await checkFloor(source);
    // `xmin` vor dem Lesen: Jede Transaktion darunter war beendet, bevor gelesen wurde, ihr Eintrag steht also in
    // `seen`. Ein `xmin` von nach dem Lesen ließe den Boden über einen Eintrag rücken, der erst danach sichtbar wurde.
    const { xmin } = await source.snapshot();
    const seen = await readAbove(source, nowMs);
    let put = 0;
    let exists = 0;
    let ok = true;
    for (const item of seen) {
      if (item.put) continue;
      const outcome = await putOne(item, now);
      if (outcome === 'failed') {
        // Nicht weiter hämmern: Der nächste Lauf versucht es wieder, der Boden bleibt davor.
        ok = false;
        break;
      }
      item.put = true;
      if (outcome === 'put') put += 1;
      else exists += 1;
    }
    if (put > 0 || exists > 0) deps.log('register_pushed', { put, exists });
    await advanceFloor(seen, xmin, nowMs);
    return { ok, put };
  }

  // „lebt“ nur nach einem Lauf, der alles abgelegt hat. Dazwischen keine Meldung: Bleibt sie länger aus, als der
  // Wächter erlaubt, alarmiert er selbst — auch wenn der Container neu startet und dabei seine Uhr verliert.
  async function report(now: Date, clean: boolean, pending: number): Promise<void> {
    if (clean) {
      lastCleanMs = now.getTime();
      await deps.heartbeat.ok();
      return;
    }
    const waitedSeconds = Math.floor((now.getTime() - lastCleanMs) / 1000);
    if (waitedSeconds > deps.alarmSeconds) {
      deps.log('register_stalled', { seconds: waitedSeconds, pending });
      await deps.heartbeat.failed();
    }
  }

  return {
    async tick() {
      const now = deps.now();
      floor ??= await loadFloor();
      let ok = false;
      let put = 0;
      let source: RegisterSource | undefined;
      try {
        source = await deps.openSource();
      } catch {
        // Der Fehlertext des Treibers kann Rechner und Anmeldung nennen; der Name des Ereignisses genügt.
        deps.log('register_source_unreachable');
      }
      if (source !== undefined) {
        try {
          ({ ok, put } = await work(source, now));
        } catch {
          deps.log('register_run_failed');
          ok = false;
        } finally {
          await source.close().catch(() => deps.log('register_close_failed'));
        }
      }
      const pending = [...known.values()].filter((item) => !item.put).length;
      await report(now, ok && pending === 0, pending);
      return { ok, put, pending, floor: floor.seq };
    },
  };
}
