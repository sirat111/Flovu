import {
  createEventRegistry,
  DISPATCH_MAX_ATTEMPTS,
  runDispatchPass,
  type DispatchPassSummary,
  type EventRegistry,
} from '@fluvo/core';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedEventDispatch,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  secondsAfter,
  seedOrderWithEvents,
} from './helpers/dispatch.js';
import { searchableFor } from './helpers/control-values.js';

// Bericht des Verteilers ueber gescheiterte Zustellungen (ADR 0056 Punkt 8): Je gebuchtem Fehlschlag und
// je sofort beendeter Zeile gibt `runDispatchPass` einen Eintrag zurueck — Tenant, Ereignis, Bestellung,
// Art, Modul, Grund, Fehlerklasse aus fester Menge, Versuch, endgueltig ja/nein und den naechsten
// Versuch. Meldung, Name und fremde Codes eines Handler-Fehlers stehen nie darin (Regel 8); nur ein
// gueltiger SQLSTATE darf mit. Die Uhr wird hereingereicht. Erfundene Personendaten.

const T0 = TUESDAY_NOON_BERLIN;
const HOUR_S = 3600;

type Failure = DispatchPassSummary['failures'][number];

function failingRegistry(): EventRegistry {
  const registry = createEventRegistry();
  registry.module('printing', (ctx) => {
    ctx.events.on('*', async () => {
      throw new Error('printer queue unavailable');
    });
  });
  return registry;
}

function failureOf(summary: DispatchPassSummary, eventId: string): Failure | undefined {
  return summary.failures.find((f) => f.eventId === eventId);
}

describe('runDispatchPass reports every booked failure without personal data', () => {
  let app: DbClient;
  let migrator: DbClient;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('a pass without failures reports none', async () => {
    const tenant = await freshTenant(migrator, 'Bericht leer');
    await recordUnboundEvent(tenant.id);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => undefined);
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(summary.failures).toEqual([]);
  });

  it('one failing handler gives exactly one entry with every field', async () => {
    const tenant = await freshTenant(migrator, 'Bericht Eintrag');
    const order = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    const eventId = order.eventIds[0] ?? '';

    const summary = await runDispatchPass(failingRegistry(), passDeps(T0, [tenant.id]));

    expect(summary.errored).toBe(1);
    expect(summary.failures).toEqual([
      {
        tenantId: tenant.id,
        eventId,
        orderId: order.orderId,
        eventType: 'order.created',
        moduleKey: 'printing',
        reason: 'handler_failed',
        errorClass: 'other',
        attempts: 1,
        final: false,
        retryAt: secondsAfter(T0, 10),
        booked: true,
      },
    ]);
    // Der Bericht stimmt mit der gebuchten Zeile ueberein.
    const state = await outboxState(app, tenant.id, eventId);
    expect(state?.attempts).toBe(1);
    expect(state?.next_attempt_at?.getTime()).toBe(secondsAfter(T0, 10).getTime());
  });

  it('an event without an order is reported with a null order', async () => {
    const tenant = await freshTenant(migrator, 'Bericht ohne Bestellung');
    const eventId = await recordUnboundEvent(tenant.id);

    const summary = await runDispatchPass(failingRegistry(), passDeps(T0, [tenant.id]));

    expect(failureOf(summary, eventId)).toMatchObject({
      tenantId: tenant.id,
      orderId: null,
      eventType: 'consent.recorded',
      moduleKey: 'printing',
    });
  });

  it('a database error keeps its SQLSTATE and nothing else of it', async () => {
    const tenant = await freshTenant(migrator, 'Bericht SQLSTATE');
    const eventId = await recordUnboundEvent(tenant.id);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        throw Object.assign(new Error('duplicate key for Erika Mustermann'), { code: '23505' });
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(failureOf(summary, eventId)).toMatchObject({
      errorClass: 'database',
      sqlstate: '23505',
    });
    expect(JSON.stringify(summary.failures)).not.toContain('Erika');
  });

  it('messages, names, thrown strings and foreign codes of a handler error never reach the report', async () => {
    const tenant = await freshTenant(migrator, 'Bericht Personendaten');
    const withMessage = await recordUnboundEvent(tenant.id);
    const withName = await recordUnboundEvent(tenant.id);
    const withString = await recordUnboundEvent(tenant.id);
    const withCode = await recordUnboundEvent(tenant.id);
    const withSqlstateAndMessage = await recordUnboundEvent(tenant.id);

    class ErikaMustermannError extends Error {
      override name = 'ErikaMustermannError';
    }
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === withMessage) {
          throw new Error('Bon fuer Erika Mustermann, +49 30 23125 999, Musterweg 1');
        }
        if (event.id === withName) throw new ErikaMustermannError('printer_offline');
        if (event.id === withString) {
          // Absichtlich kein Error-Objekt: auch ein geworfener Text darf nicht durchrutschen.
          throw 'Erika Mustermann +49 30 23125 999';
        }
        if (event.id === withCode) {
          throw Object.assign(new Error('lookup failed'), { code: 'Erika_Mustermann' });
        }
        if (event.id === withSqlstateAndMessage) {
          throw Object.assign(new Error('Key (phone)=(+49 30 23125 999) exists'), {
            code: '23505',
          });
        }
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(summary.failures).toHaveLength(5);
    for (const eventId of [withMessage, withName, withString, withCode]) {
      const failure = failureOf(summary, eventId);
      expect(failure?.errorClass).toBe('other');
      expect(failure !== undefined && 'sqlstate' in failure).toBe(false);
    }
    expect(failureOf(summary, withSqlstateAndMessage)).toMatchObject({
      errorClass: 'database',
      sqlstate: '23505',
    });

    const text = JSON.stringify(summary.failures);
    for (const fragment of [
      'Erika',
      'Mustermann',
      '23125',
      'Musterweg',
      '4930',
      'printer_offline',
      'lookup failed',
      'phone',
    ]) {
      expect(searchableFor(text, fragment)).not.toContain(fragment);
    }
  });

  it('the fifth failure is reported as final, without a next attempt', async () => {
    const tenant = await freshTenant(migrator, 'Bericht endgueltig');
    const eventId = await recordUnboundEvent(tenant.id);
    const registry = failingRegistry();

    // Je Stunde ein Durchlauf: jeder Versuch ist faellig, egal wie lang die Wartezeit ist.
    let last: DispatchPassSummary | undefined;
    for (let attempt = 1; attempt <= DISPATCH_MAX_ATTEMPTS; attempt += 1) {
      last = await runDispatchPass(
        registry,
        passDeps(secondsAfter(T0, (attempt - 1) * HOUR_S), [tenant.id]),
      );
      const failure = failureOf(last, eventId);
      expect(failure?.attempts).toBe(attempt);
      if (attempt < DISPATCH_MAX_ATTEMPTS) {
        expect(failure?.final).toBe(false);
        expect(failure?.retryAt).toBeInstanceOf(Date);
      }
    }

    expect(last?.failures).toEqual([
      {
        tenantId: tenant.id,
        eventId,
        orderId: null,
        eventType: 'consent.recorded',
        moduleKey: 'printing',
        reason: 'handler_failed',
        errorClass: 'other',
        attempts: DISPATCH_MAX_ATTEMPTS,
        final: true,
        retryAt: null,
        booked: true,
      },
    ]);
    expect((await outboxState(app, tenant.id, eventId))?.status).toBe('failed');

    // Danach faellt nichts mehr an, also wird auch nichts mehr gemeldet.
    const later = await runDispatchPass(
      registry,
      passDeps(secondsAfter(T0, DISPATCH_MAX_ATTEMPTS * HOUR_S), [tenant.id]),
    );
    expect(later.failures).toEqual([]);
  });

  it('younger events blocked behind a failed one are reported as blocked, without a module', async () => {
    const tenant = await freshTenant(migrator, 'Bericht blockiert');
    const x = await seedOrderWithEvents(migrator, tenant.id, [
      'order.created',
      'order.amended',
      'order.note_changed',
    ]);
    const failingId = x.eventIds[0] ?? '';
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === failingId) throw new Error('printer queue unavailable');
      });
    });

    for (let attempt = 1; attempt <= DISPATCH_MAX_ATTEMPTS; attempt += 1) {
      await runDispatchPass(
        registry,
        passDeps(secondsAfter(T0, (attempt - 1) * HOUR_S), [tenant.id]),
      );
    }
    expect((await outboxState(app, tenant.id, failingId))?.status).toBe('failed');

    const summary = await runDispatchPass(
      registry,
      passDeps(secondsAfter(T0, DISPATCH_MAX_ATTEMPTS * HOUR_S), [tenant.id]),
    );

    const types = ['order.amended', 'order.note_changed'];
    expect(summary.failures).toHaveLength(2);
    x.eventIds.slice(1).forEach((eventId, index) => {
      expect(failureOf(summary, eventId)).toEqual({
        tenantId: tenant.id,
        eventId,
        orderId: x.orderId,
        eventType: types[index],
        moduleKey: null,
        reason: 'blocked_by_failed',
        errorClass: null,
        attempts: 0,
        final: true,
        retryAt: null,
        booked: true,
      });
    });
  });

  it('an invalid log row is reported as invalid and final, without a module, and its raw type stays out', async () => {
    const tenant = await freshTenant(migrator, 'Bericht ungueltig');
    // Der Typ einer ungueltigen Zeile ist freier Text aus der Spalte; er darf nicht ins Log (Regel 8).
    const invalidId = await seedOrderEvent(migrator, tenant.id, {
      orderId: null,
      type: 'legacy.unknown_kind',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenant.id, invalidId);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => undefined);
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(summary.failures).toEqual([
      {
        tenantId: tenant.id,
        eventId: invalidId,
        orderId: null,
        eventType: 'unknown',
        moduleKey: null,
        reason: 'event_invalid',
        errorClass: null,
        attempts: 1,
        final: true,
        retryAt: null,
        booked: true,
      },
    ]);
    const text = JSON.stringify(summary);
    expect(text).not.toContain('legacy');
    expect(text).not.toContain('unknown_kind');
  });
});
