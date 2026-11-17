import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseStreetsImportArgs, STREETS_IMPORT_USAGE } from '../ops/streets-import-args.js';

// Argumente von `pnpm streets:import` (Muster ADR 0026). Rein, ohne Datenbank und ohne Dateisystem: Erst wenn diese
// Pruefung durch ist, liest das Skript die Datei. Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt
// statt ignoriert. `--file -` liest von stdin: So kommt die Datei auf dem Server in den Betreiber-Container, ohne dort
// liegen zu bleiben (ADR 0059). Erfundene Pfade und IDs.

const LOCAL = { PGHOST: 'localhost' };
const FILE = 'strassen/probe-erfunden.csv';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const USAGE = { ok: false, error: 'usage' };

describe('parseStreetsImportArgs', () => {
  it('reads the file; without --apply it is a dry run', () => {
    expect(parseStreetsImportArgs(['--file', FILE], LOCAL)).toEqual({
      ok: true,
      file: FILE,
      apply: false,
    });
  });

  it('reads --apply and --tenant, in any order and in the equals form', () => {
    expect(
      parseStreetsImportArgs(['--apply', `--tenant=${TENANT_ID}`, `--file=${FILE}`], LOCAL),
    ).toEqual({ ok: true, file: FILE, apply: true, tenantId: TENANT_ID });
  });

  it('takes - as stdin', () => {
    expect(parseStreetsImportArgs(['--file', '-', '--apply'], LOCAL)).toEqual({
      ok: true,
      file: '-',
      apply: true,
    });
  });

  it('asks for the usage when the file is missing or empty', () => {
    expect(parseStreetsImportArgs([], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--apply'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', ''], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file='], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', FILE, '--tenant'], LOCAL)).toEqual(USAGE);
  });

  it('rejects an unknown switch, a stray positional argument and a value on a flag', () => {
    expect(parseStreetsImportArgs(['--file', FILE, '--force'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', FILE, '--dir', 'kunden'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', FILE, 'extra'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs([FILE], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', FILE, '--apply=yes'], LOCAL)).toEqual(USAGE);
  });

  it('rejects every switch given twice', () => {
    expect(parseStreetsImportArgs(['--file', FILE, '--file', '-'], LOCAL)).toEqual(USAGE);
    expect(parseStreetsImportArgs(['--file', FILE, '--apply', '--apply'], LOCAL)).toEqual(USAGE);
    expect(
      parseStreetsImportArgs(['--file', FILE, '--tenant', TENANT_ID, '--tenant', TENANT_ID], LOCAL),
    ).toEqual(USAGE);
  });

  it('names an invalid tenant id without its value', () => {
    expect(parseStreetsImportArgs(['--file', FILE, '--tenant', 'Erika Mustermann'], LOCAL)).toEqual(
      { ok: false, error: 'invalid_input', fields: ['tenant'] },
    );
  });

  it('refuses a database host that is not local, also for the dry run', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      for (const argv of [
        ['--file', FILE],
        ['--file', FILE, '--apply'],
      ]) {
        expect(parseStreetsImportArgs(argv, { PGHOST: host })).toEqual({
          ok: false,
          error: 'remote_host',
        });
      }
    }
  });

  it('accepts every local host name', () => {
    for (const host of ['localhost', '127.0.0.1', '::1']) {
      expect(parseStreetsImportArgs(['--file', FILE], { PGHOST: host })).toMatchObject({
        ok: true,
      });
    }
  });

  it('the usage names the command and all switches', () => {
    expect(STREETS_IMPORT_USAGE).toContain('Aufruf:');
    expect(STREETS_IMPORT_USAGE).toContain('pnpm streets:import');
    expect(STREETS_IMPORT_USAGE).toContain('--file');
    expect(STREETS_IMPORT_USAGE).toContain('--apply');
    expect(STREETS_IMPORT_USAGE).toContain('--tenant');
  });
});

// Im Betreiber-Container der Server-Aufstellung ist zusaetzlich genau der Rechner `db` erlaubt.
describe('parseStreetsImportArgs inside the server container', () => {
  it('accepts the host db only together with the server-container context', () => {
    expect(
      parseStreetsImportArgs(['--file', '-', '--apply'], {
        PGHOST: 'db',
        FLOVU_OPS_CONTEXT: 'server-container',
      }),
    ).toMatchObject({ ok: true });
    expect(parseStreetsImportArgs(['--file', '-'], { PGHOST: 'db' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });

  it('refuses an unknown context, even for a local host', () => {
    expect(
      parseStreetsImportArgs(['--file', FILE], {
        PGHOST: 'localhost',
        FLOVU_OPS_CONTEXT: 'server',
      }),
    ).toEqual({ ok: false, error: 'invalid_ops_context' });
  });
});

// Der Befehl ist ueber pnpm erreichbar und zeigt auf das Skript in apps/api/ops (dort liegt es auch im
// Betreiber-Image).
describe('pnpm streets:import', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));

  it('is a script of the root package and points at an existing operator script', () => {
    const pkg: unknown = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
    const scripts =
      typeof pkg === 'object' && pkg !== null && 'scripts' in pkg ? pkg.scripts : undefined;
    const script =
      typeof scripts === 'object' && scripts !== null && 'streets:import' in scripts
        ? scripts['streets:import']
        : undefined;
    expect(script).toEqual(expect.stringContaining('apps/api/ops/streets-import.ts'));
    expect(existsSync(`${root}apps/api/ops/streets-import.ts`)).toBe(true);
  });
});
