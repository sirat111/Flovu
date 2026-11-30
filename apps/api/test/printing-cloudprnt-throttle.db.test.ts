import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  freshToken,
  type DbClient,
} from '@fluvo/db/testing';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import {
  placePrintedOrder,
  printJobStates,
  seedPrinterWithKey,
  seedPrintingRestaurant,
  type PrinterCredentials,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';
import { OK_CODE, testPrinter } from './helpers/test-printer.js';

// Drosseln der CloudPRNT-Route (ADR 0058 Pflichtbedingung, ADR 0036 D2): Ein Drucker-Schluessel laeuft nicht ab und
// darf deshalb nicht beliebig oft geraten werden. Stufen, fuer alle drei Methoden in derselben Reihenfolge:
// - je Quell-IP fuer jede Anfrage, vor Hash und Datenbank; Abfrage und Abholen teilen ein Budget, die Bestaetigung
//   hat ein eigenes — ein verbrauchtes Abfrage-Budget weist nie eine Bestaetigung ab (sonst Doppeldruck),
// - Sperre je Paar aus Quelle und angegebener Geraete-ID auf abgelehnte Ausweise: verbraucht → 429 ohne
//   Nachschlagen, auch mit dem richtigen Schluessel. Ein falsch eingestellter Drucker sperrt nur sich selbst; wer
//   von anderswo eine fremde ID beschiesst, sperrt nur sein eigenes Paar, nie den echten Drucker an dessen Adresse,
// - Deckel je Quelle ueber alle Ablehnungen: verbraucht → 429 ohne Nachschlagen fuer jede Anfrage dieser Quelle.
//   Was schon an der Paar-Sperre scheitert, zaehlt hier nicht,
// - je ausgewiesenem Drucker und je Restaurant, fuer die Bestaetigung als eigene, groessere Instanz.
// Ein Versuch wird vor dem Nachschlagen vorgemerkt und bei Erfolg wieder abgezogen: gleichzeitige Fehlversuche
// ueberholen die Sperre nicht, gueltige Ausweise verbrauchen nie Budget. Gebremst heisst 429 mit festem Body, ohne
// Echo von ID oder Schluessel. Die Uhr wird von Hand vorgestellt. Jeder Test stellt nur die gepruefte Stufe eng.
//
// Adressen aus den Dokumentationsbereichen, Schluessel erfunden.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');
const WINDOW_MS = 60_000;
// Takt eines Star-Druckers: rund alle 5 s eine Abfrage.
const POLL_INTERVAL_MS = 5_000;
const SHOP_IP = '192.0.2.10';
const OTHER_SHOP_IP = '192.0.2.20';
const GUESSING_IP = '203.0.113.21';
const OTHER_IP = '198.51.100.9';
const ROOMY = { limit: 10_000, windowMs: WINDOW_MS, maxKeys: 1_000 } as const;
const ROOMY_KEYED = { ...ROOMY, tenantLimit: 10_000, globalLimit: 100_000 } as const;
const NARROW_KEYED = { windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000 } as const;
// Zehn Minuten Abholtakt sind 120 Takte mit drei bis vier echten Anfragen gegen die Datenbank, also 360 bis 480
// Anfragen in einem Test. Allein dauert das wenige Sekunden; unter voller Last aller DB-Tests neben anderen Läufen
// reicht die allgemeine Grenze von 20 s nicht. Diese Grenze lässt dafür Raum und meldet einen Hänger weiterhin.
const TEN_MINUTES_OF_POLLING_TIMEOUT_MS = 120_000;

function narrow(limit: number): { limit: number; windowMs: number; maxKeys: number } {
  return { limit, windowMs: WINDOW_MS, maxKeys: 100 };
}

function expectThrottled(res: LightMyRequestResponse, credentials: PrinterCredentials): void {
  expect(res.statusCode).toBe(429);
  expect(res.json()).toEqual({ error: 'too_many_requests' });
  expect(res.body).not.toContain(credentials.deviceId);
  expect(res.body).not.toContain(credentials.token);
}

type ThrottleOptions = Pick<
  BuildAppOptions,
  | 'cloudPrntIpThrottle'
  | 'cloudPrntConfirmIpThrottle'
  | 'cloudPrntRejectedPairThrottle'
  | 'cloudPrntRejectedThrottle'
  | 'cloudPrntDeviceThrottle'
  | 'cloudPrntConfirmDeviceThrottle'
>;

describe('CloudPRNT throttles', () => {
  let migrator: DbClient;
  let reader: DbClient;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function appWith(
    options: ThrottleOptions,
    clock: MovableClock = movableClock(T0),
  ): FastifyInstance {
    const app = buildApp({
      deps: clock.deps,
      cloudPrntIpThrottle: ROOMY,
      cloudPrntConfirmIpThrottle: ROOMY,
      cloudPrntRejectedPairThrottle: ROOMY,
      cloudPrntRejectedThrottle: ROOMY,
      cloudPrntDeviceThrottle: ROOMY_KEYED,
      cloudPrntConfirmDeviceThrottle: ROOMY_KEYED,
      ...options,
    });
    apps.push(app);
    return app;
  }

  async function restaurantWithPrinters(
    label: string,
    count: number,
  ): Promise<readonly PrinterCredentials[]> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printers: PrinterCredentials[] = [];
    for (let i = 0; i < count; i += 1) {
      printers.push(
        await seedPrinterWithKey(migrator, restaurant.tenantId, {
          createdAt: new Date(PRINTER_ADDED.getTime() + i * 1_000),
        }),
      );
    }
    return printers;
  }

  async function onePrinter(label: string): Promise<PrinterCredentials> {
    const [printer] = await restaurantWithPrinters(label, 1);
    if (printer === undefined) throw new Error('no printer');
    return printer;
  }

  // Ein Drucker mit einem wartenden Auftrag (ueber den echten Weg angelegt).
  async function printerWithJob(label: string): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly printer: PrinterCredentials;
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const printer = await seedPrinterWithKey(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
    });
    await placePrintedOrder(restaurant, 'takeaway', T0);
    return { restaurant, printer };
  }

  function wrongKeyOf(credentials: PrinterCredentials): PrinterCredentials {
    return { deviceId: credentials.deviceId, token: freshToken() };
  }

  // Ein Ausweis fuer ein Geraet, das es nicht gibt; jede Instanz ist ein eigenes Paar.
  function strangerCredentials(): PrinterCredentials {
    return { deviceId: randomUUID(), token: freshToken() };
  }

  describe('per source address, for every request', () => {
    it('answers 429 once an address used up its budget, even with a valid credential', async () => {
      const printer = await onePrinter('Drossel IP');
      const app = appWith({ cloudPrntIpThrottle: narrow(3) });
      const device = testPrinter(app, printer, { remoteAddress: SHOP_IP });
      for (let i = 0; i < 3; i += 1) expect((await device.poll()).statusCode).toBe(200);

      const limited = await device.poll();

      expectThrottled(limited, printer);
      expect(limited.headers['retry-after']).toBe('60');
      // Eine andere Adresse hat ihr eigenes Budget.
      const elsewhere = testPrinter(app, printer, { remoteAddress: OTHER_SHOP_IP });
      expect((await elsewhere.poll()).statusCode).toBe(200);
    });

    it('also stops rejected credentials of that address with 429', async () => {
      const printer = await onePrinter('Drossel IP falsch');
      const app = appWith({ cloudPrntIpThrottle: narrow(2) });
      const guesser = testPrinter(app, strangerCredentials(), { remoteAddress: GUESSING_IP });
      expect((await guesser.poll()).statusCode).toBe(401);
      expect((await guesser.fetchJob()).statusCode).toBe(401);
      expectThrottled(await guesser.poll(), printer);
    });

    it('allows the address again once the window has elapsed', async () => {
      const printer = await onePrinter('Drossel IP Fenster');
      const clock = movableClock(T0);
      const app = appWith({ cloudPrntIpThrottle: narrow(1) }, clock);
      const device = testPrinter(app, printer, { remoteAddress: SHOP_IP });
      expect((await device.poll()).statusCode).toBe(200);
      expect((await device.poll()).statusCode).toBe(429);
      clock.advance(WINDOW_MS);
      expect((await device.poll()).statusCode).toBe(200);
    });

    it('the confirmation has its own budget: wrong credentials by DELETE are limited per address too', async () => {
      const printer = await onePrinter('Drossel IP Bestaetigung');
      const app = appWith({ cloudPrntConfirmIpThrottle: narrow(2) });
      const guesser = testPrinter(app, strangerCredentials(), { remoteAddress: GUESSING_IP });
      expect((await guesser.confirm(OK_CODE)).statusCode).toBe(401);
      expect((await guesser.confirm(OK_CODE)).statusCode).toBe(401);
      expectThrottled(await guesser.confirm(OK_CODE), printer);
      // Das Budget von Abfrage und Abholen ist davon unberuehrt.
      expect((await guesser.poll()).statusCode).toBe(401);
    });
  });

  describe('lock per pair of source and device id', () => {
    it('a locked pair answers 429 even to the right key from that source, and is free again after the window', async () => {
      const target = await onePrinter('Drossel Paar');
      const clock = movableClock(T0);
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(2) }, clock);
      const guesser = testPrinter(app, wrongKeyOf(target), { remoteAddress: SHOP_IP });
      expect((await guesser.poll()).statusCode).toBe(401);
      expect((await guesser.poll()).statusCode).toBe(401);
      expectThrottled(await guesser.poll(), target);

      const real = testPrinter(app, target, { remoteAddress: SHOP_IP });
      const blocked = await real.poll();
      expectThrottled(blocked, target);
      expect(blocked.headers['retry-after']).toBe('60');
      expectThrottled(await real.fetchJob(), target);

      clock.advance(WINDOW_MS);
      expect((await real.poll()).statusCode).toBe(200);
    });

    it('the same device id from another source with the right key prints, while someone guesses it elsewhere', async () => {
      const { restaurant, printer } = await printerWithJob('Drossel Paar anderswo');
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(2) });
      const guesser = testPrinter(app, wrongKeyOf(printer), { remoteAddress: GUESSING_IP });
      expect((await guesser.poll()).statusCode).toBe(401);
      expect((await guesser.poll()).statusCode).toBe(401);
      expectThrottled(await guesser.poll(), printer);

      const real = testPrinter(app, printer, { remoteAddress: SHOP_IP });
      expect(await real.printNext()).not.toBeNull();
      expect((await printJobStates(reader, restaurant.tenantId)).map((job) => job.status)).toEqual([
        'printed',
      ]);
    });

    it('a guessed id locks only its own pair: another id from the guessing source is checked and then locked on its own', async () => {
      const [target, neighbour] = await restaurantWithPrinters('Drossel Paar Nachbar', 2);
      if (target === undefined || neighbour === undefined) throw new Error('no printers');
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(1) });
      const guesser = testPrinter(app, wrongKeyOf(target), { remoteAddress: GUESSING_IP });
      expect((await guesser.poll()).statusCode).toBe(401);
      expectThrottled(await guesser.poll(), target);

      expect(
        (await testPrinter(app, neighbour, { remoteAddress: GUESSING_IP }).poll()).statusCode,
      ).toBe(200);
      // Ein falscher Schluessel fuer die andere ID wird geprueft (401) — und sperrt danach deren Paar.
      const otherGuess = testPrinter(app, wrongKeyOf(neighbour), { remoteAddress: GUESSING_IP });
      expect((await otherGuess.poll()).statusCode).toBe(401);
      expectThrottled(await otherGuess.poll(), neighbour);
      expectThrottled(
        await testPrinter(app, neighbour, { remoteAddress: GUESSING_IP }).poll(),
        neighbour,
      );
    });

    it('counts a key that differs only in its last character, a longer or shorter key and a different key alike', async () => {
      const target = await onePrinter('Drossel Paar gleich');
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(4) });
      const last = target.token.slice(-1);
      const variants = [
        `${target.token.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`,
        `${target.token}A`,
        target.token.slice(0, -1),
        freshToken(),
      ];
      const answers: string[] = [];
      for (const token of variants) {
        const res = await testPrinter(app, { deviceId: target.deviceId, token }).poll();
        expect(res.statusCode).toBe(401);
        answers.push(JSON.stringify([res.statusCode, res.body, res.headers['www-authenticate']]));
      }
      expect(new Set(answers).size).toBe(1);
      // Jede der vier Ablehnungen hat genau einmal gezaehlt: die fuenfte Anfrage ist gebremst.
      expectThrottled(await testPrinter(app, target).poll(), target);
    });

    it('DELETE with a wrong key from the address of the real printer is locked like POST', async () => {
      const printer = await onePrinter('Drossel Paar Bestaetigung');
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(2) });
      expect((await testPrinter(app, printer, { remoteAddress: SHOP_IP }).poll()).statusCode).toBe(
        200,
      );
      const guesser = testPrinter(app, wrongKeyOf(printer), { remoteAddress: SHOP_IP });
      expect((await guesser.confirm(OK_CODE)).statusCode).toBe(401);
      expect((await guesser.confirm(OK_CODE)).statusCode).toBe(401);
      expectThrottled(await guesser.confirm(OK_CODE), printer);
    });

    it('simultaneous wrong attempts do not overtake the lock: at most the limit is checked', async () => {
      const target = await onePrinter('Drossel Paar gleichzeitig');
      const app = appWith({ cloudPrntRejectedPairThrottle: narrow(10) });
      const guesser = testPrinter(app, wrongKeyOf(target), { remoteAddress: GUESSING_IP });

      const answers = await Promise.all(Array.from({ length: 20 }, () => guesser.poll()));

      const codes = answers.map((res) => res.statusCode);
      expect(codes.filter((code) => code === 401).length).toBeLessThanOrEqual(10);
      expect(codes.filter((code) => code === 401 || code === 429)).toHaveLength(20);
    });
  });

  describe('a misconfigured printer behind the same address', () => {
    // Zwoelf Ablehnungen je Minute, wie ein Drucker mit falschem Schluessel im Takt von 5 s.
    const DEFAULT_LIKE = {
      cloudPrntRejectedPairThrottle: narrow(10),
      cloudPrntRejectedThrottle: narrow(60),
    } as const;

    it(
      'never locks out three valid printers, polling for ten minutes',
      async () => {
        const printers = await restaurantWithPrinters('Drossel falsch eingestellt', 3);
        const clock = movableClock(T0);
        const app = appWith(DEFAULT_LIKE, clock);
        const misconfigured = testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP });
        const devices = printers.map((credentials) =>
          testPrinter(app, credentials, { remoteAddress: SHOP_IP }),
        );
        const valid = new Set<number>();
        const wrong = new Set<number>();
        const ticks = (10 * WINDOW_MS) / POLL_INTERVAL_MS;
        for (let tick = 0; tick < ticks; tick += 1) {
          wrong.add((await misconfigured.poll()).statusCode);
          for (const device of devices) valid.add((await device.poll()).statusCode);
          clock.advance(POLL_INTERVAL_MS);
        }
        expect([...valid]).toEqual([200]);
        expect([...wrong].sort()).toEqual([401, 429]);
      },
      TEN_MINUTES_OF_POLLING_TIMEOUT_MS,
    );

    it('never locks them out right after a restart either (fresh app, no warm-up)', async () => {
      const printers = await restaurantWithPrinters('Drossel Neustart', 3);
      const app = appWith(DEFAULT_LIKE);
      const misconfigured = testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP });
      for (let i = 0; i < 12; i += 1) await misconfigured.poll();

      for (const credentials of printers) {
        const device = testPrinter(app, credentials, { remoteAddress: SHOP_IP });
        expect((await device.poll()).statusCode).toBe(200);
      }
    });

    // Ohne Ausweis oder mit einer ID, die keine UUID ist, wird nichts nachgeschlagen: Solche Anfragen zaehlen nicht
    // als Ablehnung und sperren die Adresse nie, auch nicht unter dem kleinsten Deckel.
    it('a printer without credentials or with an id that is no UUID never locks the address', async () => {
      const printers = await restaurantWithPrinters('Drossel ohne Ausweis', 3);
      const clock = movableClock(T0);
      const app = appWith({ cloudPrntRejectedThrottle: narrow(1) }, clock);
      const noUuid = testPrinter(
        app,
        { deviceId: 'drucker-tresen', token: freshToken() },
        { remoteAddress: SHOP_IP },
      );
      const devices = printers.map((credentials) =>
        testPrinter(app, credentials, { remoteAddress: SHOP_IP }),
      );
      const valid = new Set<number>();
      const rejected = new Set<number>();
      const ticks = (2 * WINDOW_MS) / POLL_INTERVAL_MS;
      for (let tick = 0; tick < ticks; tick += 1) {
        const bare = await app.inject({
          method: 'POST',
          url: '/api/cloudprnt',
          remoteAddress: SHOP_IP,
          payload: { statusCode: '200%20OK' },
        });
        rejected.add(bare.statusCode);
        rejected.add((await noUuid.poll()).statusCode);
        for (const device of devices) valid.add((await device.poll()).statusCode);
        clock.advance(POLL_INTERVAL_MS);
      }
      expect([...valid]).toEqual([200]);
      expect([...rejected]).toEqual([401]);
    });
  });

  describe('cap per source over all rejections', () => {
    it('stops guessing over many device ids; even the right key of an id never seen there fetches nothing', async () => {
      const { restaurant, printer } = await printerWithJob('Drossel Deckel');
      const app = appWith({ cloudPrntRejectedThrottle: narrow(5) });
      for (let i = 0; i < 5; i += 1) {
        const guess = testPrinter(app, strangerCredentials(), { remoteAddress: GUESSING_IP });
        expect((await guess.poll()).statusCode).toBe(401);
      }
      const limited = await testPrinter(app, strangerCredentials(), {
        remoteAddress: GUESSING_IP,
      }).poll();
      expectThrottled(limited, printer);
      expect(limited.headers['retry-after']).toBe('60');

      expectThrottled(
        await testPrinter(app, printer, { remoteAddress: GUESSING_IP }).fetchJob(),
        printer,
      );
      expect(await printJobStates(reader, restaurant.tenantId)).toMatchObject([
        { status: 'queued', fetched_at: null },
      ]);
      // Eine andere Quelle ist frei.
      expect(
        (await testPrinter(app, strangerCredentials(), { remoteAddress: OTHER_IP }).poll())
          .statusCode,
      ).toBe(401);
    });

    it('also stops guessing by DELETE over many device ids', async () => {
      const printer = await onePrinter('Drossel Deckel Bestaetigung');
      const app = appWith({ cloudPrntRejectedThrottle: narrow(3) });
      for (let i = 0; i < 3; i += 1) {
        const guess = testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP });
        expect((await guess.confirm(OK_CODE)).statusCode).toBe(401);
      }
      expectThrottled(
        await testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP }).confirm(OK_CODE),
        printer,
      );
    });

    it('attempts stopped at a locked pair do not count towards the cap', async () => {
      const printer = await onePrinter('Drossel Deckel Paar');
      const app = appWith({
        cloudPrntRejectedPairThrottle: narrow(1),
        cloudPrntRejectedThrottle: narrow(2),
      });
      const misconfigured = testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP });
      expect((await misconfigured.poll()).statusCode).toBe(401);
      for (let i = 0; i < 5; i += 1) expect((await misconfigured.poll()).statusCode).toBe(429);

      // Die zweite Ablehnung der Quelle ist noch frei: ein anderes Paar wird geprueft.
      const other = testPrinter(app, wrongKeyOf(printer), { remoteAddress: SHOP_IP });
      expect((await other.poll()).statusCode).toBe(401);
      expectThrottled(
        await testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP }).poll(),
        printer,
      );
    });
  });

  describe('valid credentials never use up the rejection budget', () => {
    it(
      'three printers behind one address poll for ten minutes under the smallest limits',
      async () => {
        const printers = await restaurantWithPrinters('Drossel Dauerbetrieb', 3);
        const clock = movableClock(T0);
        const app = appWith(
          { cloudPrntRejectedPairThrottle: narrow(1), cloudPrntRejectedThrottle: narrow(1) },
          clock,
        );
        const devices = printers.map((credentials) =>
          testPrinter(app, credentials, { remoteAddress: SHOP_IP }),
        );
        const codes = new Set<number>();
        const ticks = (10 * WINDOW_MS) / POLL_INTERVAL_MS;
        for (let tick = 0; tick < ticks; tick += 1) {
          for (const device of devices) codes.add((await device.poll()).statusCode);
          clock.advance(POLL_INTERVAL_MS);
        }
        expect([...codes]).toEqual([200]);
        // Das eine erlaubte Fehlversuch-Budget ist danach noch frei — und greift dann.
        const guesser = testPrinter(app, strangerCredentials(), { remoteAddress: SHOP_IP });
        expect((await guesser.poll()).statusCode).toBe(401);
        expect((await guesser.poll()).statusCode).toBe(429);
      },
      TEN_MINUTES_OF_POLLING_TIMEOUT_MS,
    );
  });

  describe('per printer and per restaurant', () => {
    it('throttles one printer without slowing down another printer of the same restaurant', async () => {
      const [first, second] = await restaurantWithPrinters('Drossel Geraet', 2);
      if (first === undefined || second === undefined) throw new Error('no printers');
      const clock = movableClock(T0);
      const app = appWith(
        { cloudPrntDeviceThrottle: { ...NARROW_KEYED, limit: 2, tenantLimit: 100 } },
        clock,
      );
      const busy = testPrinter(app, first, { remoteAddress: SHOP_IP });
      const calm = testPrinter(app, second, { remoteAddress: SHOP_IP });
      expect((await busy.poll()).statusCode).toBe(200);
      expect((await busy.fetchJob()).statusCode).toBe(404);

      expectThrottled(await busy.poll(), first);
      expect((await calm.poll()).statusCode).toBe(200);

      clock.advance(WINDOW_MS);
      expect((await busy.poll()).statusCode).toBe(200);
    });

    it('caps a restaurant without slowing down the printer of another restaurant', async () => {
      const [first, second] = await restaurantWithPrinters('Drossel Restaurant A', 2);
      const [elsewhere] = await restaurantWithPrinters('Drossel Restaurant B', 1);
      if (first === undefined || second === undefined || elsewhere === undefined) {
        throw new Error('no printers');
      }
      const app = appWith({
        cloudPrntDeviceThrottle: { ...NARROW_KEYED, limit: 100, tenantLimit: 3 },
      });
      const a1 = testPrinter(app, first, { remoteAddress: SHOP_IP });
      const a2 = testPrinter(app, second, { remoteAddress: SHOP_IP });
      expect((await a1.poll()).statusCode).toBe(200);
      expect((await a1.poll()).statusCode).toBe(200);
      expect((await a2.poll()).statusCode).toBe(200);

      expectThrottled(await a2.poll(), second);
      const b = testPrinter(app, elsewhere, { remoteAddress: OTHER_SHOP_IP });
      expect((await b.poll()).statusCode).toBe(200);
    });

    it('a throttled printer uses up neither the rejection budget of its pair nor of its address', async () => {
      const printer = await onePrinter('Drossel Geraet Ablehnung');
      const app = appWith({
        cloudPrntRejectedPairThrottle: narrow(1),
        cloudPrntRejectedThrottle: narrow(1),
        cloudPrntDeviceThrottle: { ...NARROW_KEYED, limit: 1, tenantLimit: 100 },
      });
      const device = testPrinter(app, printer, { remoteAddress: SHOP_IP });
      expect((await device.poll()).statusCode).toBe(200);
      for (let i = 0; i < 3; i += 1) expectThrottled(await device.poll(), printer);

      // Die eine erlaubte Ablehnung ist noch frei; danach greift die Sperre wirklich.
      const guesser = testPrinter(app, wrongKeyOf(printer), { remoteAddress: SHOP_IP });
      expect((await guesser.poll()).statusCode).toBe(401);
      expectThrottled(await guesser.poll(), printer);
    });
  });

  describe('a confirmation of a valid printer is never throttled', () => {
    it.each<readonly [string, ThrottleOptions]>([
      ['the per-address budget of polling and fetching', { cloudPrntIpThrottle: narrow(2) }],
      [
        'the per-printer budget of polling and fetching',
        { cloudPrntDeviceThrottle: { ...NARROW_KEYED, limit: 2, tenantLimit: 100 } },
      ],
      [
        'the per-restaurant budget of polling and fetching',
        { cloudPrntDeviceThrottle: { ...NARROW_KEYED, limit: 100, tenantLimit: 2 } },
      ],
    ])('is booked as printed although %s is used up', async (_label, options) => {
      const { restaurant, printer } = await printerWithJob('Drossel Bestaetigung');
      const app = appWith(options);
      const device = testPrinter(app, printer, { remoteAddress: SHOP_IP });
      expect((await device.poll()).statusCode).toBe(200);
      expect((await device.fetchJob()).statusCode).toBe(200);
      expectThrottled(await device.poll(), printer);

      expect((await device.confirm(OK_CODE)).statusCode).toBe(200);

      expect(await printJobStates(reader, restaurant.tenantId)).toMatchObject([
        { status: 'printed' },
      ]);
    });
  });
});
