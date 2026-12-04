import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { recordPrinterPoll } from '@fluvo/module-printing';
import type { PrinterCondition } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  conditionReportedAtOf,
  printerHealthOf,
  seedPrinter,
  seedPrintingRestaurant,
  type PrintingRestaurant,
} from './helpers/printing-fixture.js';

// Lebenszeichen und Zustand aus der Abfrage eines Druckers (ADR 0058, Migration 0051). Der Drucker fragt alle paar
// Sekunden; geschrieben wird deshalb nur, wenn das letzte Lebenszeichen fehlt oder aelter als zehn Sekunden ist, oder
// wenn sich der gemeldete Zustand aendert — dann sofort. `printer_condition_at` sagt, seit wann der Zustand gilt, und
// aendert sich nur mit ihm oder wenn er nach Ablauf (eine Minute ohne Meldung) wieder gemeldet wird. `printer_condition_reported_at` sagt, wann der Zustand zuletzt gemeldet wurde; es folgt
// jedem Schreiben mit lesbarem Zustand, damit ein nicht mehr gemeldeter Zustand ablaufen kann. Ein unlesbarer Zustand
// (`null`) laesst den gemerkten samt Meldezeit stehen und erneuert nur das Lebenszeichen. Geschrieben wird ueber
// Restaurant UND Drucker und nur fuer einen nicht widerrufenen Drucker; ein Restaurant aendert nie den Drucker eines
// anderen.
// Gelesen als `fluvo_app` unter RLS. Erfundene Testdaten.

const T0 = new Date('2026-10-06T10:00:00.000Z');
const PRINTER_ADDED = new Date('2026-09-01T08:00:00.000Z');

function at(ms: number): Date {
  return new Date(T0.getTime() + ms);
}

describe('recordPrinterPoll', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function freshPrinter(label: string): Promise<{
    readonly restaurant: PrintingRestaurant;
    readonly deviceId: string;
  }> {
    const restaurant = await seedPrintingRestaurant(migrator, label);
    const deviceId = await seedPrinter(migrator, restaurant.tenantId, { createdAt: PRINTER_ADDED });
    return { restaurant, deviceId };
  }

  function reportedAt(restaurant: PrintingRestaurant, deviceId: string) {
    return conditionReportedAtOf(reader, restaurant.tenantId, deviceId);
  }

  function poll(
    tenantId: string,
    deviceId: string,
    condition: PrinterCondition | null,
    now: Date,
  ): Promise<void> {
    return withTenant(tenantId, (tx) =>
      recordPrinterPoll(tx, { tenant_id: tenantId, device_id: deviceId }, condition, now),
    );
  }

  it('the first poll records the sign of life, the condition and since when it holds', async () => {
    const { restaurant, deviceId } = await freshPrinter('Erste Abfrage');

    await poll(restaurant.tenantId, deviceId, 'ok', T0);

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: 'ok',
      printer_condition_at: T0.toISOString(),
    });
  });

  it('a first poll without a readable condition records only the sign of life', async () => {
    const { restaurant, deviceId } = await freshPrinter('Erste Abfrage unlesbar');

    await poll(restaurant.tenantId, deviceId, null, T0);

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: null,
      printer_condition_at: null,
    });
  });

  it('writes nothing for the same condition within ten seconds', async () => {
    const { restaurant, deviceId } = await freshPrinter('Innerhalb zehn Sekunden');
    await poll(restaurant.tenantId, deviceId, 'ok', T0);

    await poll(restaurant.tenantId, deviceId, 'ok', at(9_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: 'ok',
      printer_condition_at: T0.toISOString(),
    });
  });

  it('renews the sign of life after ten seconds, but not since when the unchanged condition holds', async () => {
    const { restaurant, deviceId } = await freshPrinter('Nach zehn Sekunden');
    await poll(restaurant.tenantId, deviceId, 'ok', T0);

    await poll(restaurant.tenantId, deviceId, 'ok', at(11_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(11_000).toISOString(),
      printer_condition: 'ok',
      printer_condition_at: T0.toISOString(),
    });
  });

  it('a change of condition is written at once, also within ten seconds', async () => {
    const { restaurant, deviceId } = await freshPrinter('Wechsel sofort');
    await poll(restaurant.tenantId, deviceId, 'ok', T0);

    await poll(restaurant.tenantId, deviceId, 'paper_out', at(2_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(2_000).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: at(2_000).toISOString(),
    });

    await poll(restaurant.tenantId, deviceId, 'ok', at(4_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(4_000).toISOString(),
      printer_condition: 'ok',
      printer_condition_at: at(4_000).toISOString(),
    });
  });

  it('an unreadable condition keeps the known one and renews only the sign of life', async () => {
    const { restaurant, deviceId } = await freshPrinter('Unlesbar behaelt');
    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);

    await poll(restaurant.tenantId, deviceId, null, at(5_000));
    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: T0.toISOString(),
    });

    await poll(restaurant.tenantId, deviceId, null, at(11_000));
    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(11_000).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: T0.toISOString(),
    });
  });

  it('records when the condition was last reported, renewed with every written readable condition', async () => {
    const { restaurant, deviceId } = await freshPrinter('Meldezeit');

    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);
    expect(await reportedAt(restaurant, deviceId)).toBe(T0.toISOString());

    // Innerhalb von zehn Sekunden und unveraendert wird nichts geschrieben.
    await poll(restaurant.tenantId, deviceId, 'paper_out', at(5_000));
    expect(await reportedAt(restaurant, deviceId)).toBe(T0.toISOString());

    await poll(restaurant.tenantId, deviceId, 'paper_out', at(11_000));
    expect(await reportedAt(restaurant, deviceId)).toBe(at(11_000).toISOString());
    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(11_000).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: T0.toISOString(),
    });

    // Unlesbar: nur das Lebenszeichen, die Meldezeit bleibt.
    await poll(restaurant.tenantId, deviceId, null, at(30_000));
    expect(await reportedAt(restaurant, deviceId)).toBe(at(11_000).toISOString());

    await poll(restaurant.tenantId, deviceId, 'ok', at(31_000));
    expect(await reportedAt(restaurant, deviceId)).toBe(at(31_000).toISOString());
  });

  it('the same condition reported again after it expired holds from the new report on', async () => {
    const { restaurant, deviceId } = await freshPrinter('Gleicher Zustand nach Ablauf');
    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);

    await poll(restaurant.tenantId, deviceId, 'paper_out', at(300_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(300_000).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: at(300_000).toISOString(),
    });
  });

  it('the same condition after expiry restarts at once, also within ten seconds of the last sign of life', async () => {
    const { restaurant, deviceId } = await freshPrinter('Gleicher Zustand nach Ablauf sofort');
    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);
    // Unlesbare Abfragen halten nur das Lebenszeichen frisch; die Meldung laeuft ab.
    await poll(restaurant.tenantId, deviceId, null, at(295_000));

    await poll(restaurant.tenantId, deviceId, 'paper_out', at(300_000));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(300_000).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: at(300_000).toISOString(),
    });
  });

  it('the same condition reported again within a minute keeps since when it holds', async () => {
    const { restaurant, deviceId } = await freshPrinter('Gleicher Zustand vor Ablauf');
    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);

    await poll(restaurant.tenantId, deviceId, 'paper_out', at(59_999));

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: at(59_999).toISOString(),
      printer_condition: 'paper_out',
      printer_condition_at: T0.toISOString(),
    });
  });

  it('a first poll without a readable condition records no report time', async () => {
    const { restaurant, deviceId } = await freshPrinter('Meldezeit unlesbar');

    await poll(restaurant.tenantId, deviceId, null, T0);

    expect(await reportedAt(restaurant, deviceId)).toBeNull();
  });

  it('writes nothing for a revoked printer', async () => {
    const restaurant = await seedPrintingRestaurant(migrator, 'Widerrufen');
    const deviceId = await seedPrinter(migrator, restaurant.tenantId, {
      createdAt: PRINTER_ADDED,
      revokedAt: at(-60_000),
    });

    await poll(restaurant.tenantId, deviceId, 'paper_out', T0);

    expect(await printerHealthOf(reader, restaurant.tenantId, deviceId)).toEqual({
      last_seen_at: null,
      printer_condition: null,
      printer_condition_at: null,
    });
    expect(await reportedAt(restaurant, deviceId)).toBeNull();
  });

  it('A does not touch a printer of B, even when naming its id', async () => {
    const a = await freshPrinter('Zwei Restaurants A');
    const b = await freshPrinter('Zwei Restaurants B');
    await poll(b.restaurant.tenantId, b.deviceId, 'ok', T0);

    await poll(a.restaurant.tenantId, b.deviceId, 'paper_out', at(20_000));

    expect(await printerHealthOf(reader, b.restaurant.tenantId, b.deviceId)).toEqual({
      last_seen_at: T0.toISOString(),
      printer_condition: 'ok',
      printer_condition_at: T0.toISOString(),
    });
    expect(await reportedAt(b.restaurant, b.deviceId)).toBe(T0.toISOString());
    // A sieht den Drucker von B gar nicht.
    expect(await printerHealthOf(reader, a.restaurant.tenantId, b.deviceId)).toBeUndefined();
    expect(await reportedAt(a.restaurant, b.deviceId)).toBeUndefined();
  });
});
