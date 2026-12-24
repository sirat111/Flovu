import type { ErrorSource } from '@fluvo/schemas';
import type { ReportLogger } from './logger.js';
import { createArming, type WatcherReset } from './watcher-arming.js';
import { createOutboxLog } from './watcher-outbox-log.js';

// Versand-Warteschlange an den Waechter (ADR 0060 Abschnitt 6): `enqueue` legt nur in eine begrenzte Liste und
// kehrt sofort zurueck, gesendet wird nacheinander und getrennt davon. Nimmt der Waechter eine Nachricht nicht an,
// folgt gut eine Minute spaeter genau ein zweiter Versuch; danach ist sie verloren. Beides wird mit fester Zeile
// protokolliert (nur Fehlerart und Anzahl, nie Adresse oder Fehlerobjekt). Ist die Liste voll, wird verworfen und
// gezaehlt. Was verloren ging, erfaehrt der Aufrufer ueber `onLost`.

export type { WatcherReset } from './watcher-arming.js';

// Schickt eine Nachricht; `true`, wenn der Waechter sie angenommen hat. Wirft nie.
export type WatcherSend = (body: string) => Promise<boolean>;

// Wie viele Nachrichten je Quelle ein Eintrag vertritt: `withheld` fasst mehrere zusammen, jede andere ist eine.
// Geht er verloren, gelten genau so viele als zurueckgehalten.
export type MessageCounts = Readonly<Record<ErrorSource, number>>;

export interface OutboxItem {
  readonly body: string;
  readonly kind: string | null;
  readonly count: number;
  readonly standsFor: MessageCounts;
}

// `busy`: Eine Nachricht oder ein Erfolgs-Ping ist unterwegs oder wartet auf den zweiten Versuch. `broken`: Zuletzt
// ging eine Nachricht verloren und seither kam keine an, oder der Waechter laesst sich nicht wieder scharf stellen.
export type OutboxState = 'settled' | 'busy' | 'broken';

export interface Outbox {
  enqueue(item: OutboxItem): void;
  // Startet faellige zweite Versuche: einen versaeumten Erfolgs-Ping und hoechstens eine Nachricht je Takt.
  retry(t: number): void;
  state(): OutboxState;
  // Schreibt die Zahl verworfener Nachrichten seit dem letzten Aufruf, falls es welche gab.
  reportDropped(): void;
  reportNotArmed(): void;
  idle(): Promise<void>;
  // Herunterfahren: Zweite Versuche folgen sofort. Nach der Frist gilt der Rest als verloren.
  close(): Promise<void>;
}

// Der Waechter zaehlt je Eintrag hoechstens fuenf Rufe in der Minute, und eine Nachricht samt Ping kostet zwei. Wer an
// dieser Grenze scheiterte, braucht deshalb gut eine Minute Abstand, und je Takt geht nur eine Nachricht hinaus.
const RETRY_PAUSE_MS = 65_000;
// Deutlich unter der Zeitgrenze, nach der der Server beim Herunterfahren abbricht.
const CLOSE_TIMEOUT_MS = 6_000;

async function waitAtMost(ms: number, work: Promise<void>, onTimeout: () => void): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      onTimeout();
      resolve();
    }, ms);
  });
  await Promise.race([work, timeout]);
  clearTimeout(timer);
}

export function createOutbox(options: {
  readonly log: ReportLogger;
  readonly now: () => Date;
  readonly send: WatcherSend;
  readonly reset?: WatcherReset;
  readonly queueSize: number;
  // Eine Nachricht erreicht niemanden: beide Versuche gescheitert, kein Platz in der Liste oder still angenommen, weil
  // der Waechter noch auf „gestoert“ stand.
  readonly onLost: (messages: MessageCounts) => void;
}): Outbox {
  const { log, now, send, reset, queueSize, onLost } = options;
  const lines = createOutboxLog(log);
  const arming = createArming({ log, now, reset, firstMakeUpAfterMs: RETRY_PAUSE_MS });
  const queue: OutboxItem[] = [];
  // Einmal gescheitert: `held` wartet, `released` ist fuer den zweiten Versuch frei. Beide zusammen sind so begrenzt
  // wie die Liste der neuen Nachrichten.
  const held: { readonly item: OutboxItem; readonly failedAt: number }[] = [];
  const released: OutboxItem[] = [];
  let current: OutboxItem | null = null;
  let dropped = 0;
  let broken = false;
  let sending: Promise<void> | null = null;
  let makeUpDue = false;
  let lastPingTried = false;
  let closing: 'no' | 'waiting' | 'given_up' = 'no';

  function lose(item: OutboxItem): void {
    broken = true;
    onLost(item.standsFor);
  }

  function secondAttemptFailed(item: OutboxItem): void {
    lines.undelivered(item);
    lose(item);
  }

  function firstAttemptFailed(item: OutboxItem): void {
    lines.deliveryFailed(item);
    if (held.length + released.length >= queueSize) secondAttemptFailed(item);
    else if (closing === 'waiting') released.push(item);
    else held.push({ item, failedAt: now().getTime() });
  }

  // Der Ping laeuft erst nach der Antwort auf die Nachricht und vor der naechsten: Kaeme er erst nach einer
  // neuen Meldung an, stuende der Waechter wieder auf „in Ordnung“, ohne dass sie gemeldet worden waere.
  async function deliver(item: OutboxItem, onFailure: (item: OutboxItem) => void): Promise<void> {
    let delivered: boolean;
    current = item;
    try {
      delivered = await send(item.body);
    } catch {
      delivered = false;
    }
    current = null;
    if (!delivered) {
      // Nach der Frist beim Herunterfahren steht die Nachricht schon als verloren im Protokoll.
      if (closing !== 'given_up') onFailure(item);
      return;
    }
    broken = false;
    if (arming.state() !== 'armed') onLost(item.standsFor);
    await arming.arm();
  }

  // Der naechste Prozess weiss nicht mehr, dass ein Ping fehlt.
  const isLastPingDue = (): boolean =>
    closing === 'waiting' && !lastPingTried && arming.state() !== 'armed';

  // Fehlt ein Ping, geht er jeder Nachricht voraus, sonst kaeme sie still an. Neue Nachrichten zuerst: Ein zweiter
  // Versuch haelt nie eine auf, die noch gar nicht hinausging.
  async function drain(): Promise<void> {
    for (;;) {
      if (makeUpDue) {
        makeUpDue = false;
        await arming.makeUp();
      }
      const fresh = queue.shift();
      const next = fresh ?? released.shift();
      if (next === undefined) {
        if (!isLastPingDue()) return;
        lastPingTried = true;
        await arming.makeUp();
        continue;
      }
      current = next;
      // Ohne Versaeumnis kein Warten: Vor einem Absturz zaehlt jeder Augenblick.
      if (arming.isPingFirst()) await arming.arm();
      // Die Frist lief waehrend des Pings ab: Die Nachricht steht schon als verloren im Protokoll.
      if (closing === 'given_up') return;
      await deliver(next, fresh === undefined ? secondAttemptFailed : firstAttemptFailed);
    }
  }

  function pump(): void {
    if (sending !== null) return;
    sending = drain()
      // `deliver` faengt jeden Fehler je Nachricht selbst; landet doch etwas hier, bleibt es sichtbar.
      .catch(() => lines.sendLoopFailed())
      .finally(() => {
        sending = null;
        if (queue.length + released.length > 0 || isLastPingDue()) pump();
      });
  }

  async function idle(): Promise<void> {
    while (sending !== null) await sending;
  }

  function giveUp(): void {
    closing = 'given_up';
    const left = [
      ...(current === null ? [] : [current]),
      ...queue.splice(0),
      ...released.splice(0),
      ...held.splice(0).map((entry) => entry.item),
    ];
    for (const item of left) lines.undelivered(item);
  }

  return {
    enqueue(item) {
      if (queue.length >= queueSize) {
        dropped += 1;
        lose(item);
        return;
      }
      queue.push(item);
      pump();
    },
    retry(t) {
      makeUpDue = arming.isMakeUpDue(t);
      const oldest = held[0];
      if (oldest !== undefined && t - oldest.failedAt >= RETRY_PAUSE_MS) {
        held.shift();
        released.push(oldest.item);
      }
      if (makeUpDue || released.length > 0) pump();
    },
    state() {
      const waiting = queue.length + held.length + released.length > 0;
      if (sending !== null || waiting || arming.state() === 'missed') return 'busy';
      return broken || arming.state() === 'failed' ? 'broken' : 'settled';
    },
    reportDropped() {
      if (dropped === 0) return;
      log.warn(
        { event: 'error_report_queue_full', dropped },
        'error report messages were dropped because the queue was full',
      );
      dropped = 0;
    },
    reportNotArmed: () => arming.reportNotArmed(),
    idle,
    async close() {
      closing = 'waiting';
      released.push(...held.splice(0).map((entry) => entry.item));
      // Vor wartenden Nachrichten ein Ping, sonst kaemen sie still an; ohne sie genuegt der letzte.
      makeUpDue = released.length > 0 && arming.state() !== 'armed';
      if (released.length > 0 || isLastPingDue()) pump();
      await waitAtMost(CLOSE_TIMEOUT_MS, idle(), giveUp);
    },
  };
}
