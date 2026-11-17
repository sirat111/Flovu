import { describe, expect, it } from 'vitest';
import { parseRegisterPrinterArgs, REGISTER_PRINTER_USAGE } from '../ops/register-printer-args.js';

// Argumente von `pnpm printer:register` (Muster ADR 0026). Rein, ohne Datenbank: erst wenn diese Pruefung durch
// ist, verbindet sich das Skript. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert;
// ein Tippfehler soll nie einen Drucker beim falschen Restaurant anlegen. Erfundene IDs.

const LOCAL = { PGHOST: 'localhost' };
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const LABEL = 'Drucker Tresen (erfunden)';

describe('parseRegisterPrinterArgs', () => {
  it('reads the tenant and the label', () => {
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--label', LABEL], LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
      label: LABEL,
    });
  });

  it('the label is optional', () => {
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID], LOCAL)).toEqual({
      ok: true,
      tenantId: TENANT_ID,
    });
  });

  it('accepts the equals form, any order of the switches and every local host name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      expect(
        parseRegisterPrinterArgs([`--label=${LABEL}`, `--tenant=${TENANT_ID}`], { PGHOST: host }),
      ).toEqual({ ok: true, tenantId: TENANT_ID, label: LABEL });
    }
  });

  it('rejects an unknown switch', () => {
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--kind', 'printer'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a stray positional argument', () => {
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID, 'extra'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a missing tenant or a switch without value', () => {
    expect(parseRegisterPrinterArgs([], LOCAL)).toEqual({ ok: false, error: 'usage' });
    expect(parseRegisterPrinterArgs(['--label', LABEL], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
    expect(parseRegisterPrinterArgs(['--tenant'], LOCAL)).toEqual({ ok: false, error: 'usage' });
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--label'], LOCAL)).toEqual({
      ok: false,
      error: 'usage',
    });
  });

  it('rejects a switch given twice', () => {
    const otherTenant = '7e57e57e-0000-4000-8000-0000000000a2';
    expect(
      parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--tenant', otherTenant], LOCAL),
    ).toEqual({ ok: false, error: 'usage' });
    expect(
      parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--label', 'a', '--label', 'b'], LOCAL),
    ).toEqual({ ok: false, error: 'usage' });
  });

  it('names the invalid switches without their values', () => {
    expect(
      parseRegisterPrinterArgs(['--tenant', 'Erika Mustermann', '--label', ''], LOCAL),
    ).toEqual({ ok: false, error: 'invalid_input', fields: ['tenant', 'label'] });
    expect(
      parseRegisterPrinterArgs(['--tenant', TENANT_ID, '--label', 'x'.repeat(101)], LOCAL),
    ).toEqual({ ok: false, error: 'invalid_input', fields: ['label'] });
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID], { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('the usage names both switches', () => {
    expect(REGISTER_PRINTER_USAGE).toContain('Aufruf:');
    expect(REGISTER_PRINTER_USAGE).toContain('pnpm printer:register');
    expect(REGISTER_PRINTER_USAGE).toContain('--tenant');
    expect(REGISTER_PRINTER_USAGE).toContain('--label');
  });
});

// Im Betreiber-Container der Server-Aufstellung ist zusätzlich genau der Rechner `db` erlaubt.
describe('parseRegisterPrinterArgs inside the server container', () => {
  it('accepts the host db only together with the server-container context', () => {
    expect(
      parseRegisterPrinterArgs(['--tenant', TENANT_ID], {
        PGHOST: 'db',
        FLOVU_OPS_CONTEXT: 'server-container',
      }),
    ).toMatchObject({ ok: true });
    expect(parseRegisterPrinterArgs(['--tenant', TENANT_ID], { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('refuses an unknown context, even for a local host', () => {
    expect(
      parseRegisterPrinterArgs(['--tenant', TENANT_ID], {
        PGHOST: 'localhost',
        FLOVU_OPS_CONTEXT: 'server',
      }),
    ).toEqual({
      ok: false,
      error: 'invalid_ops_context',
    });
  });
});
