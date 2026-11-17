import { describe, expect, it } from 'vitest';
import { parseCreateTenantArgs } from '../ops/create-tenant-args.js';

// Argumente von `pnpm tenant:create` (ADR 0026 Teilentscheidung 6-A). Rein, ohne Datenbank: erst wenn
// diese Pruefung durch ist, verbindet sich das Skript. Erfundene Namen.

const LOCAL = { PGHOST: 'localhost' };
const BASE = [
  '--name',
  'Testlokal Beispiel (erfunden)',
  '--timezone',
  'Europe/Berlin',
  '--cutoff',
  '04:00',
];

describe('parseCreateTenantArgs', () => {
  it('reads name, time zone and cutoff, without invitation by default', () => {
    expect(parseCreateTenantArgs(BASE, LOCAL)).toEqual({
      ok: true,
      input: {
        name: 'Testlokal Beispiel (erfunden)',
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
      },
      invite: false,
    });
  });

  it('asks for the first owner invitation with --invite', () => {
    const parsed = parseCreateTenantArgs([...BASE, '--invite'], LOCAL);
    expect(parsed.ok && parsed.invite).toBe(true);
  });

  it('accepts the equals form and every local host name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      const parsed = parseCreateTenantArgs(
        ['--name=Testlokal (erfunden)', '--timezone=Europe/Vienna', '--cutoff=05:30'],
        { PGHOST: host },
      );
      expect(parsed.ok).toBe(true);
    }
  });

  it('rejects an unknown switch', () => {
    expect(parseCreateTenantArgs([...BASE, '--email', 'x@example.invalid'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseCreateTenantArgs([...BASE, '--force'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a stray positional argument and a value on --invite', () => {
    expect(parseCreateTenantArgs([...BASE, 'extra'], LOCAL)).toEqual({ ok: false, error: 'usage' });
    expect(parseCreateTenantArgs([...BASE, '--invite=yes'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a missing switch', () => {
    expect(parseCreateTenantArgs(BASE.slice(0, 4), LOCAL)).toEqual({ ok: false, error: 'usage' });
  });

  it('rejects a switch given twice', () => {
    expect(parseCreateTenantArgs([...BASE, '--cutoff', '05:00'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('names the invalid fields without their values', () => {
    const parsed = parseCreateTenantArgs(
      ['--name', '   ', '--timezone', 'Mars/Olympus', '--cutoff', '25:00'],
      LOCAL,
    );
    expect(parsed).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['name', 'timezone', 'cutoff'],
    });
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseCreateTenantArgs(BASE, { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });
});

// Im Betreiber-Container der Server-Aufstellung ist zusätzlich genau der Rechner `db` erlaubt.
describe('parseCreateTenantArgs inside the server container', () => {
  it('accepts the host db only together with the server-container context', () => {
    expect(
      parseCreateTenantArgs(BASE, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' }),
    ).toMatchObject({ ok: true });
    expect(parseCreateTenantArgs(BASE, { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('refuses an unknown context, even for a local host', () => {
    expect(
      parseCreateTenantArgs(BASE, { PGHOST: 'localhost', FLOVU_OPS_CONTEXT: 'server' }),
    ).toEqual({
      ok: false,
      error: 'invalid_ops_context',
    });
  });
});
