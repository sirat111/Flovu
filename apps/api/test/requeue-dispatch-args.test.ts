import { describe, expect, it } from 'vitest';
import { parseRequeueDispatchArgs, REQUEUE_DISPATCH_USAGE } from '../ops/requeue-dispatch-args.js';

// Argumente von `pnpm dispatch:requeue` (ADR 0056 Punkt 8, Muster ADR 0026). Rein, ohne Datenbank: erst
// wenn diese Pruefung durch ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und
// Reste werden abgelehnt statt ignoriert. Erfundene IDs.

const LOCAL = { PGHOST: 'localhost' };
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const ORDER_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const BASE = ['--tenant', TENANT_ID, '--order', ORDER_ID];

describe('parseRequeueDispatchArgs', () => {
  it('reads the tenant and the order', () => {
    expect(parseRequeueDispatchArgs(BASE, LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      orderId: ORDER_ID,
    });
  });

  it('accepts the equals form, any order of the switches and every local host name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      expect(
        parseRequeueDispatchArgs([`--order=${ORDER_ID}`, `--tenant=${TENANT_ID}`], {
          PGHOST: host,
        }),
      ).toEqual({ ok: true, tenantId: TENANT_ID, orderId: ORDER_ID });
    }
  });

  it('rejects an unknown switch', () => {
    expect(parseRequeueDispatchArgs([...BASE, '--all'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseRequeueDispatchArgs([...BASE, '--status', 'failed'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a stray positional argument', () => {
    expect(parseRequeueDispatchArgs([...BASE, 'extra'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a missing switch or a switch without value', () => {
    expect(parseRequeueDispatchArgs(['--tenant', TENANT_ID], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseRequeueDispatchArgs(['--order', ORDER_ID], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseRequeueDispatchArgs([], LOCAL)).toEqual({ ok: false, error: 'usage' });
    expect(parseRequeueDispatchArgs(['--tenant', TENANT_ID, '--order'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a switch given twice', () => {
    expect(parseRequeueDispatchArgs([...BASE, '--order', ORDER_ID], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('names the invalid switches without their values', () => {
    expect(
      parseRequeueDispatchArgs(['--tenant', 'Erika Mustermann', '--order', '42'], LOCAL),
    ).toEqual({ ok: false, error: 'invalid_input', fields: ['tenant', 'order'] });
    expect(parseRequeueDispatchArgs(['--tenant', TENANT_ID, '--order', 'x'], LOCAL)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['order'],
    });
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseRequeueDispatchArgs(BASE, { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('the usage names both switches', () => {
    expect(REQUEUE_DISPATCH_USAGE).toContain('Aufruf:');
    expect(REQUEUE_DISPATCH_USAGE).toContain('--tenant');
    expect(REQUEUE_DISPATCH_USAGE).toContain('--order');
  });
});

// Im Betreiber-Container der Server-Aufstellung ist zusätzlich genau der Rechner `db` erlaubt.
describe('parseRequeueDispatchArgs inside the server container', () => {
  it('accepts the host db only together with the server-container context', () => {
    expect(
      parseRequeueDispatchArgs(BASE, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' }),
    ).toMatchObject({ ok: true });
    expect(parseRequeueDispatchArgs(BASE, { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('refuses an unknown context, even for a local host', () => {
    expect(
      parseRequeueDispatchArgs(BASE, { PGHOST: 'localhost', FLOVU_OPS_CONTEXT: 'server' }),
    ).toEqual({
      ok: false,
      error: 'invalid_ops_context',
    });
  });
});
