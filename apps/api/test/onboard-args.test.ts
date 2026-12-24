import { describe, expect, it } from 'vitest';
import { ONBOARD_USAGE, parseOnboardArgs } from '../ops/onboard-args.js';

// Argumente von `pnpm onboard`. Rein, ohne Datenbank und ohne Dateisystem: Erst wenn diese Pruefung durch ist,
// liest das Skript den Kunden-Ordner. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt
// ignoriert; ein Tippfehler soll nie still ein Restaurant anlegen. Erfundene Pfade und IDs.

const LOCAL = { PGHOST: 'localhost' };
const DIR = 'kunden/testlokal-probe';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const USAGE = { ok: false, error: 'usage' };

describe('parseOnboardArgs', () => {
  it('asks for the usage when the folder is missing or empty', () => {
    expect(parseOnboardArgs([], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--apply'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', ''], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir='], LOCAL)).toEqual(USAGE);
  });

  it('rejects an unknown switch, also one that looks like tenant:create', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--force'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', DIR, '--name', 'Testlokal (erfunden)'], LOCAL)).toEqual(
      USAGE,
    );
    expect(parseOnboardArgs(['--dir', DIR, '--timezone', 'Europe/Berlin'], LOCAL)).toEqual(USAGE);
  });

  it('rejects a stray positional argument and a value on a flag', () => {
    expect(parseOnboardArgs(['--dir', DIR, 'extra'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs([DIR], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', DIR, '--apply=yes'], LOCAL)).toEqual(USAGE);
  });

  it('rejects every switch given twice', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--dir', DIR], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', DIR, '--apply', '--apply'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', DIR, '--apply', '--invite', '--invite'], LOCAL)).toEqual(
      USAGE,
    );
    expect(
      parseOnboardArgs(
        ['--dir', DIR, '--tenant', TENANT_ID, '--tenant', TENANT_ID, '--apply'],
        LOCAL,
      ),
    ).toEqual(USAGE);
  });

  // Ohne --apply gibt es die Einladung nur für ein schon angelegtes Restaurant: Sie holt nach, was nach einem Import
  // fehlt. Ohne --tenant hätte sie kein Restaurant.
  it('allows --invite without --apply only together with --tenant', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--invite'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--invite', '--dir', DIR], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--invite'], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: false,
      invite: true,
      tenantId: TENANT_ID,
    });
  });

  it('still names --tenant as invalid when only inviting, without its value', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--tenant', 'keine-uuid', '--invite'], LOCAL)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['tenant'],
    });
  });

  it('refuses a remote host also when only inviting', () => {
    expect(
      parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--invite'], {
        PGHOST: 'db.example.invalid',
      }),
    ).toEqual({ ok: false, error: 'remote_host' });
  });

  it('names --tenant as invalid when it is not a UUID, without its value', () => {
    for (const value of ['keine-uuid', '', '7e57e57e-0000-4000-8000']) {
      expect(parseOnboardArgs(['--dir', DIR, '--tenant', value, '--apply'], LOCAL)).toEqual({
        ok: false,
        error: 'invalid_input',
        fields: ['tenant'],
      });
    }
  });

  it('refuses a database host that is not local', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(parseOnboardArgs(['--dir', DIR, '--apply'], { PGHOST: host })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('accepts every local host name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      expect(parseOnboardArgs(['--dir', DIR], { PGHOST: host }).ok).toBe(true);
    }
  });

  it('reads a dry run by default', () => {
    expect(parseOnboardArgs(['--dir', DIR], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: false,
      invite: false,
    });
    expect(parseOnboardArgs([`--dir=${DIR}`], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: false,
      invite: false,
    });
  });

  it('reads --apply and --apply --invite', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--apply'], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: true,
      invite: false,
    });
    expect(parseOnboardArgs(['--apply', '--invite', '--dir', DIR], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: true,
      invite: true,
    });
  });

  it('reads an existing tenant to import into, with and without --apply', () => {
    expect(
      parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--apply', '--invite'], LOCAL),
    ).toEqual({ ok: true, dir: DIR, apply: true, invite: true, tenantId: TENANT_ID });
    expect(parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: false,
      invite: false,
      tenantId: TENANT_ID,
    });
  });

  it('leaves the tenant out of a run that creates a new restaurant', () => {
    const parsed = parseOnboardArgs(['--dir', DIR, '--apply'], LOCAL);
    if (!parsed.ok) throw new Error('expected valid arguments');
    expect('tenantId' in parsed).toBe(false);
  });
});

// `--stdin` liest den Ordner aus der Zeile von `pnpm onboard:pack` statt von der Platte (ADR 0057): Auf dem Server
// liegt so nie eine Datei. Genau eine der beiden Quellen ist Pflicht; alle übrigen Schalter gelten unverändert.
describe('parseOnboardArgs with --stdin', () => {
  it('reads a dry run from stdin, without a folder', () => {
    const parsed = parseOnboardArgs(['--stdin'], LOCAL);
    expect(parsed).toEqual({ ok: true, stdin: true, apply: false, invite: false });
    if (!parsed.ok) throw new Error('expected valid arguments');
    expect('dir' in parsed).toBe(false);
  });

  it('keeps --apply, --invite and --tenant as they are', () => {
    expect(parseOnboardArgs(['--stdin', '--apply', '--invite'], LOCAL)).toEqual({
      ok: true,
      stdin: true,
      apply: true,
      invite: true,
    });
    expect(parseOnboardArgs(['--tenant', TENANT_ID, '--stdin', '--apply'], LOCAL)).toEqual({
      ok: true,
      stdin: true,
      apply: true,
      invite: false,
      tenantId: TENANT_ID,
    });
    expect(parseOnboardArgs(['--stdin', '--tenant', TENANT_ID, '--invite'], LOCAL)).toEqual({
      ok: true,
      stdin: true,
      apply: false,
      invite: true,
      tenantId: TENANT_ID,
    });
  });

  // Jeweils neben dem abgelehnten Aufruf der angenommene: Die Ablehnung muss an der Kombination liegen.
  it('refuses --dir and --stdin together, in either order', () => {
    expect(parseOnboardArgs(['--stdin', '--apply'], LOCAL)).toMatchObject({ ok: true });
    expect(parseOnboardArgs(['--dir', DIR, '--apply'], LOCAL)).toMatchObject({ ok: true });
    expect(parseOnboardArgs(['--dir', DIR, '--stdin'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--stdin', '--dir', DIR, '--apply'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs([`--dir=${DIR}`, '--stdin', '--tenant', TENANT_ID], LOCAL)).toEqual(
      USAGE,
    );
  });

  it('asks for the usage when neither --dir nor --stdin is given', () => {
    expect(parseOnboardArgs(['--stdin', '--apply', '--invite'], LOCAL)).toMatchObject({
      ok: true,
    });
    expect(parseOnboardArgs(['--apply', '--invite'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--stdin', '--tenant', TENANT_ID, '--invite'], LOCAL)).toMatchObject({
      ok: true,
    });
    expect(parseOnboardArgs(['--tenant', TENANT_ID, '--invite'], LOCAL)).toEqual(USAGE);
  });

  it('rejects --stdin given twice or with a value', () => {
    expect(parseOnboardArgs(['--stdin'], LOCAL)).toMatchObject({ ok: true });
    expect(parseOnboardArgs(['--stdin', '--stdin'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--stdin=yes'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--stdin', '-'], LOCAL)).toEqual(USAGE);
  });

  it('allows --invite without --apply only together with --tenant, as with a folder', () => {
    expect(parseOnboardArgs(['--stdin', '--tenant', TENANT_ID, '--invite'], LOCAL)).toMatchObject({
      ok: true,
    });
    expect(parseOnboardArgs(['--stdin', '--invite'], LOCAL)).toEqual(USAGE);
  });

  it('names --tenant as invalid without its value', () => {
    expect(parseOnboardArgs(['--stdin', '--tenant', 'keine-uuid', '--apply'], LOCAL)).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['tenant'],
    });
  });

  it('refuses a remote host and accepts db only in the server container', () => {
    expect(parseOnboardArgs(['--stdin', '--apply'], { PGHOST: 'db.example.invalid' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
    expect(parseOnboardArgs(['--stdin', '--apply'], { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
    expect(
      parseOnboardArgs(['--stdin', '--apply'], {
        PGHOST: 'db',
        FLOVU_OPS_CONTEXT: 'server-container',
      }),
    ).toMatchObject({ ok: true, stdin: true });
  });

  it('names --stdin and the packing command in the usage', () => {
    expect(ONBOARD_USAGE).toContain('--stdin');
    expect(ONBOARD_USAGE).toContain('onboard:pack');
  });

  // Im Betreiber-Container gibt es kein pnpm: Die Hilfe nennt dort den Aufruf über node mit denselben Schaltern.
  it('names the node call for the operator container in the usage', () => {
    const line = ONBOARD_USAGE.split('\n').find((text) => text.includes('Betreiber-Container'));
    expect(line).toBeDefined();
    expect(ONBOARD_USAGE).toContain(
      'node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/onboard.ts',
    );
    expect(ONBOARD_USAGE).toContain('mit denselben Schaltern');
    expect(ONBOARD_USAGE.split('\n')[0]).toMatch(/^Aufruf: pnpm --silent onboard \(--dir/);
  });
});

// Im Betreiber-Container der Server-Aufstellung ist zusätzlich genau der Rechner `db` erlaubt.
describe('parseOnboardArgs inside the server container', () => {
  it('accepts the host db only together with the server-container context', () => {
    expect(
      parseOnboardArgs(['--dir', DIR, '--apply'], {
        PGHOST: 'db',
        FLOVU_OPS_CONTEXT: 'server-container',
      }),
    ).toMatchObject({ ok: true });
    expect(parseOnboardArgs(['--dir', DIR, '--apply'], { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('refuses an unknown context, even for a local host', () => {
    expect(
      parseOnboardArgs(['--dir', DIR, '--apply'], {
        PGHOST: 'localhost',
        FLOVU_OPS_CONTEXT: 'server',
      }),
    ).toEqual({
      ok: false,
      error: 'invalid_ops_context',
    });
  });
});

// Ein neuer Link für den schon vorhandenen Inhaber: nur für ein genanntes Restaurant und nie zusammen mit Anlegen,
// Import oder Erst-Einladung, damit ein Aufruf genau eine Sache tut.
describe('parseOnboardArgs with --owner-reset', () => {
  it('accepts --owner-reset together with --tenant, from a folder and from stdin', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--owner-reset'], LOCAL)).toEqual(
      { ok: true, dir: DIR, apply: false, invite: false, ownerReset: true, tenantId: TENANT_ID },
    );
    expect(parseOnboardArgs(['--stdin', '--owner-reset', '--tenant', TENANT_ID], LOCAL)).toEqual({
      ok: true,
      stdin: true,
      apply: false,
      invite: false,
      ownerReset: true,
      tenantId: TENANT_ID,
    });
  });

  it('refuses --owner-reset without --tenant', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--owner-reset'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs(['--stdin', '--owner-reset'], LOCAL)).toEqual(USAGE);
  });

  it('refuses --owner-reset together with --apply or --invite', () => {
    const base = ['--dir', DIR, '--tenant', TENANT_ID, '--owner-reset'];
    expect(parseOnboardArgs([...base, '--apply'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs([...base, '--invite'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs([...base, '--apply', '--invite'], LOCAL)).toEqual(USAGE);
  });

  it('refuses --owner-reset given twice or with a value', () => {
    const base = ['--dir', DIR, '--tenant', TENANT_ID];
    expect(parseOnboardArgs([...base, '--owner-reset', '--owner-reset'], LOCAL)).toEqual(USAGE);
    expect(parseOnboardArgs([...base, '--owner-reset=yes'], LOCAL)).toEqual(USAGE);
  });

  it('names --tenant as invalid and refuses a remote host like every other call', () => {
    expect(
      parseOnboardArgs(['--dir', DIR, '--tenant', 'keine-uuid', '--owner-reset'], LOCAL),
    ).toEqual({ ok: false, error: 'invalid_input', fields: ['tenant'] });
    expect(
      parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--owner-reset'], {
        PGHOST: 'db.example.invalid',
      }),
    ).toEqual({ ok: false, error: 'remote_host' });
  });

  it('leaves the result of every other call without the switch as it was', () => {
    expect(parseOnboardArgs(['--dir', DIR, '--tenant', TENANT_ID, '--invite'], LOCAL)).toEqual({
      ok: true,
      dir: DIR,
      apply: false,
      invite: true,
      tenantId: TENANT_ID,
    });
  });

  it('explains the switch in the usage text', () => {
    expect(ONBOARD_USAGE).toContain('--owner-reset');
  });
});
