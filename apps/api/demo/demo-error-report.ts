import { WatcherMessageSchema, type WatcherMessage } from '@fluvo/schemas';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { FlushableReporter } from '../src/error-report/log-reporter.js';
import { createWatcherSend } from '../src/error-report/send.js';
import { createWatcherReporter } from '../src/error-report/watcher-reporter.js';
import {
  seedAnnahmeCookie,
  seedDayRestaurant,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Vorfuehrung des Fehler-Meldewegs (ADR 0060): ein Serverfehler geht als Nachricht an einen Waechter auf diesem
// Rechner, nur mit technischen Kennungen; ueber die Meldungs-Kennung finden sich Tenant und Bestellung im
// Protokoll; die Tablet-App meldet ohne Personendaten; eine Fehlerserie wird gebuendelt; ein Geraet ohne
// Anmeldung wird abgewiesen. Der Waechter ist hier ein kleiner Empfaenger auf 127.0.0.1, kein echter Dienst.

const VERSION = 'vorfuehrung-1';
const BUNDLE_WINDOW_MS = 30 * 60_000;
const SERIES = 20;
// Ein erfundener Fehlertext mit Personendaten: er darf nirgends hinausgehen.
const CRASH_TEXT = 'Absturz bei Erika Beispiel, +49 30 23125 999 (erfunden)';

function short(id: string | undefined): string {
  return id === undefined ? '—' : `${id.slice(0, 8)}…`;
}

interface FakeWatcher {
  readonly messages: WatcherMessage[];
  readonly url: string;
  close(): Promise<void>;
}

// Nimmt Nachrichten an wie ein Waechter-Dienst und merkt sie sich.
async function startFakeWatcher(): Promise<FakeWatcher> {
  const messages: WatcherMessage[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const parsed = WatcherMessageSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString()));
      if (parsed.success) messages.push(parsed.data);
      response.statusCode = parsed.success ? 200 : 400;
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo; // listen(0, host) liefert immer eine AddressInfo.
  return {
    messages,
    url: `http://127.0.0.1:${port}/melden`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// Logzeilen als Objekte, ohne Zeitstempel.
function entries(lines: readonly string[]): Record<string, unknown>[] {
  return lines.flatMap((line) => {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== 'object' || parsed === null) return [];
    return [Object.fromEntries(Object.entries(parsed))];
  });
}

function showMessage(ui: DemoUi, message: WatcherMessage): void {
  const fields = Object.entries(message)
    .map(([key, value]) => `${key}=${key === 'report_id' ? short(String(value)) : String(value)}`)
    .join(', ');
  ui.print(`     Nachricht an den Wächter: ${fields}`);
}

const ID_KEYS = ['tenant_id', 'order_id', 'reported_order_id', 'event_id', 'device_id', 'module'];

export async function demoErrorReport(migrator: Migrator, ui: DemoUi): Promise<void> {
  let clock = new Date('2026-10-13T10:00:00.000Z');
  // Wirft beim zweiten Blick auf die Uhr nach dem Scharfschalten: der erste gehoert der Anmeldung, der zweite
  // der Route. So entsteht ein unerwarteter Fehler mitten in einer echten Bestell-Route.
  let failInCalls = 0;
  const deps = {
    now: (): Date => {
      if (failInCalls > 0) {
        failInCalls -= 1;
        if (failInCalls === 0) throw new Error(CRASH_TEXT);
      }
      return clock;
    },
    newId: (): string => randomUUID(),
    randomBytes: (size: number): Buffer => randomBytes(size),
  };
  const watcher = await startFakeWatcher();
  // Wächter und App schließen auch, wenn schon das Einrichten scheitert — sonst hinge die Vorführung.
  try {
    const lines: string[] = [];
    let reporter: FlushableReporter | undefined;
    const app = buildApp({
      deps,
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      appVersion: { current: VERSION },
      errorReporter: (log) => {
        reporter = createWatcherReporter({
          log,
          now: () => clock,
          send: createWatcherSend({ url: watcher.url }),
        });
        return reporter;
      },
    });
    const settle = async (): Promise<void> => {
      await reporter?.idle();
    };
    const restaurant = await seedDayRestaurant(migrator, 'Meldeweg (erfunden)');
    const cookie = await seedAnnahmeCookie(migrator, restaurant.id, clock);
    const orderId = randomUUID();
    const crash = () => {
      failInCalls = 2;
      return app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/time`,
        headers: { cookie },
      });
    };
    try {
      ui.heading(
        31,
        'Fehler im Betrieb: ein Serverfehler erreicht den Wächter',
        'Eine Bestell-Route bricht unerwartet ab; der Fehlertext enthält erfundene Personendaten. Die Antwort ist ein schlichtes 500. Beim Wächter kommt eine Nachricht an — nur mit technischen Kennungen und einer Meldungs-Kennung, ohne Fehlertext und ohne Restaurant- oder Bestell-ID.',
      );
      await ui.expectStatus('Bestell-Route bricht ab', 500, crash);
      await settle();
      const first = watcher.messages[0];
      ui.check(watcher.messages.length === 1 && first !== undefined, 'genau eine Nachricht kam an');
      if (first === undefined) return;
      showMessage(ui, first);
      const sent = JSON.stringify(watcher.messages);
      ui.check(
        !ID_KEYS.some((key) => key in first),
        'keine Tenant-, Bestell- oder Geräte-ID darin',
      );
      ui.check(
        !sent.includes('Erika') && !sent.includes(restaurant.id),
        'kein Fehlertext, kein Restaurant',
      );

      ui.heading(
        32,
        'Über die Meldungs-Kennung ins Server-Protokoll',
        'Nur im Protokoll auf dem Server stehen Tenant und Bestellung — zu finden über die Meldungs-Kennung aus der Nachricht.',
      );
      const line = entries(lines).find(
        (entry) => entry['event'] === 'error_report' && entry['report_id'] === first.report_id,
      );
      ui.print(
        `     Protokollzeile zu ${short(first.report_id)}: Restaurant ${short(String(line?.['tenant_id']))}, Bestellung ${short(String(line?.['order_id']))}, Route ${String(line?.['route'])}`,
      );
      ui.check(line?.['tenant_id'] === restaurant.id, 'das Restaurant steht im Protokoll');
      ui.check(line?.['order_id'] === orderId, 'die Bestellung steht im Protokoll');
      ui.check(!lines.join('\n').includes('Erika'), 'auch im Protokoll kein Fehlertext');

      ui.heading(
        33,
        'Die Tablet-App meldet einen Fehler',
        'Das angemeldete Tablet meldet einen Schema-Bruch — nur Werte aus festen Listen. Ein Feld mit freiem Text wird abgewiesen.',
      );
      const before = watcher.messages.length;
      await ui.expectStatus('Tablet meldet einen Schema-Bruch', 204, () =>
        app.inject({
          method: 'POST',
          url: '/api/client-errors',
          headers: { cookie },
          payload: {
            reports: [
              {
                kind: 'client.schema_mismatch',
                error_type: 'ZodError',
                route: '/api/orders',
                version: VERSION,
                count: 1,
              },
            ],
          },
        }),
      );
      await settle();
      const fromTablet = watcher.messages[before];
      if (fromTablet !== undefined) showMessage(ui, fromTablet);
      ui.check(fromTablet?.source === 'client', 'die Nachricht nennt das Tablet als Quelle');
      ui.check(
        fromTablet !== undefined && !ID_KEYS.some((key) => key in fromTablet),
        'ohne Geräte- oder Restaurant-ID',
      );
      await ui.expectStatus('Tablet schickt freien Text als Fehlertyp', 400, () =>
        app.inject({
          method: 'POST',
          url: '/api/client-errors',
          headers: { cookie },
          payload: {
            reports: [
              {
                kind: 'client.unexpected',
                error_type: 'Erika Beispiel (erfunden)',
                route: 'app',
                version: VERSION,
                count: 1,
              },
            ],
          },
        }),
      );
      await settle();
      ui.check(!JSON.stringify(watcher.messages).includes('Erika'), 'der freie Text kam nicht an');

      ui.heading(
        34,
        'Eine Fehlerserie wird gebündelt',
        `Derselbe Fehler kommt ${SERIES}-mal hintereinander. Beim Wächter kommt keine neue Nachricht an; nach dem Bündel-Fenster von 30 Minuten eine einzige Sammelnachricht mit der Anzahl.`,
      );
      const beforeSeries = watcher.messages.length;
      for (let i = 0; i < SERIES; i += 1) await crash();
      await settle();
      ui.check(watcher.messages.length === beforeSeries, `${SERIES} Fehler, keine neue Nachricht`);
      clock = new Date(clock.getTime() + BUNDLE_WINDOW_MS + 60_000);
      reporter?.flush();
      await settle();
      const summary = watcher.messages[beforeSeries];
      if (summary !== undefined) showMessage(ui, summary);
      ui.check(
        watcher.messages.length === beforeSeries + 1 &&
          summary?.message === 'repeated' &&
          summary.count === SERIES &&
          summary.report_id === first.report_id,
        `eine Sammelnachricht mit Anzahl ${SERIES}, unter derselben Meldungs-Kennung`,
      );

      ui.heading(
        35,
        'Ein Gerät ohne Anmeldung wird abgewiesen',
        'Wer nicht angemeldet ist, kann nichts melden — so bleibt der Alarmkanal aus dem offenen Internet geschlossen.',
      );
      const beforeAnonymous = watcher.messages.length;
      await ui.expectStatus('Meldung ohne Anmeldung', 401, () =>
        app.inject({
          method: 'POST',
          url: '/api/client-errors',
          payload: {
            reports: [
              {
                kind: 'client.unexpected',
                error_type: 'TypeError',
                route: 'app',
                version: VERSION,
                count: 1,
              },
            ],
          },
        }),
      );
      await settle();
      ui.check(watcher.messages.length === beforeAnonymous, 'beim Wächter kam nichts an');
    } finally {
      await app.close();
    }
  } finally {
    await watcher.close();
  }
}
