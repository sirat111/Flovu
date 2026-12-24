import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { ImportSheetSchema } from '@fluvo/schemas';
import { readCustomerFolderStream } from '../ops/customer-folder-stream.js';
import {
  readCustomerFolder,
  type CustomerFile,
  type CustomerFolder,
} from '../ops/read-customer-folder.js';
import { runOnboardPack, type OnboardPackPorts } from '../ops/run-onboard-pack.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import { bytesOf, NO_WAIT, restaurantCsv, templateText } from './helpers/onboard-folder.js';

// `pnpm onboard:pack --dir <Kunden-Ordner>` macht auf dem Rechner des Betreibers aus dem Ordner genau eine Zeile auf
// stdout; `pnpm onboard --stdin` macht im Betreiber-Container daraus wieder denselben Ordner, ohne dass dort eine
// Datei liegt (ADR 0057). Der Packer braucht weder Datenbank noch Umgebungsdatei; Fehler gehen nur auf stderr, ohne
// Pfad und ohne Inhalt. Erfundene Pfade und Inhalte.

const DIR = 'C:/kunden/testlokal-geheimordner';

type Files = Extract<CustomerFolder, { kind: 'ok' }>['files'];

const ok = (text: string | Uint8Array): CustomerFile => ({
  kind: 'ok',
  bytes: typeof text === 'string' ? bytesOf(text) : text,
});

const ZONES =
  'Ortsteil;PLZ;Mindestbestellwert;Gebühr;Lieferzeit\r\nTestviertel (erfunden);99999;15,00;2,50;40\r\n';
const HOURS = 'Tag;Von;Bis\r\nMontag;11:00;22:00\r\n';

// Ein Ordner im Speicher, ohne Liefergebiet und Öffnungszeiten; einzelne Dateien ersetzbar.
function folder(overrides: Partial<Files> = {}): CustomerFolder {
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': ok(
        'Name;Zeitzone;Tagesgrenze\r\nTestlokal Pack (erfunden);Europe/Berlin;04:00\r\n',
      ),
      'kategorien.csv': ok('Kategorie\r\nTestgerichte\r\n'),
      'gerichte.csv': ok('Kategorie;Name\r\nTestgerichte;Käsespätzle (erfunden)\r\n'),
      'extras.csv': ok('Name;Preis\r\nTestextra;0,50\r\n'),
      'pflichtauswahl.csv': ok('Gruppe;Auswahl\r\nTestsoße;Grün\r\n'),
      'lieferzonen.csv': { kind: 'missing' },
      'oeffnungszeiten.csv': { kind: 'missing' },
      ...overrides,
    },
  };
}

interface Run {
  readonly code: number;
  readonly outs: readonly string[];
  readonly errs: readonly string[];
  readonly folders: readonly string[];
}

async function pack(
  argv: readonly string[],
  readFolder: OnboardPackPorts['readFolder'] = async () => folder(),
  stdoutIsInteractive = false,
): Promise<Run> {
  const outs: string[] = [];
  const errs: string[] = [];
  const folders: string[] = [];
  const code = await runOnboardPack(
    argv,
    {
      readFolder: (dir) => {
        folders.push(dir);
        return readFolder(dir);
      },
      stdoutIsInteractive: () => stdoutIsInteractive,
    },
    {
      out: (text) => {
        outs.push(text);
      },
      err: (text) => {
        errs.push(text);
      },
    },
  );
  return { code, outs, errs, folders };
}

// Die eine Zeile eines erfolgreichen Laufs.
function onlyLine(r: Run): string {
  expect(r.code).toBe(0);
  expect(r.errs).toEqual([]);
  expect(r.outs).toHaveLength(1);
  const [line] = r.outs;
  if (line === undefined) throw new Error('expected one line');
  return line;
}

const parsedLine = (line: string): unknown => JSON.parse(line);

// Die Bytes jeder Datei als Zahlenliste, damit der Vergleich nicht an der Art der Byte-Ansicht hängt.
function comparable(result: { kind: string; files?: Files }): unknown {
  if (result.files === undefined) return result.kind;
  return Object.fromEntries(
    Object.entries(result.files).map(([name, file]) => [
      name,
      file.kind === 'ok' ? { kind: 'ok', bytes: [...file.bytes] } : file,
    ]),
  );
}

async function* chunks(parts: readonly (string | Uint8Array)[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield typeof part === 'string' ? bytesOf(part) : part;
}

describe('runOnboardPack — the line', () => {
  it('writes exactly one line of printable ASCII and nothing on stderr', async () => {
    const r = await pack(['--dir', DIR]);
    const line = onlyLine(r);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    expect(r.folders).toEqual([DIR]);
  });

  it('carries version 1 and every file as Base64 of its exact bytes', async () => {
    const line = onlyLine(await pack(['--dir', DIR]));
    const expected = folder();
    if (expected.kind !== 'ok') throw new Error('Testaufbau');
    expect(parsedLine(line)).toEqual({
      v: 1,
      files: Object.fromEntries(
        Object.entries(expected.files).map(([name, file]) => [
          name,
          file.kind === 'ok' ? Buffer.from(file.bytes).toString('base64') : undefined,
        ]),
      ),
    });
  });

  it('leaves out an optional file that is missing', async () => {
    const line = onlyLine(
      await pack(['--dir', DIR], async () =>
        folder({ 'extras.csv': { kind: 'missing' }, 'pflichtauswahl.csv': { kind: 'missing' } }),
      ),
    );
    const parsed = parsedLine(line);
    expect(parsed).toMatchObject({ v: 1 });
    const files =
      typeof parsed === 'object' && parsed !== null && 'files' in parsed ? parsed.files : undefined;
    expect(Object.keys(files ?? {}).sort()).toEqual([
      'gerichte.csv',
      'kategorien.csv',
      'restaurant.csv',
    ]);
  });

  it('carries delivery zones and opening hours as Base64 of their exact bytes and leaves out the one that is missing', async () => {
    const both = parsedLine(
      onlyLine(
        await pack(['--dir', DIR], async () =>
          folder({ 'lieferzonen.csv': ok(ZONES), 'oeffnungszeiten.csv': ok(HOURS) }),
        ),
      ),
    );
    expect(both).toMatchObject({
      v: 1,
      files: {
        'lieferzonen.csv': Buffer.from(bytesOf(ZONES)).toString('base64'),
        'oeffnungszeiten.csv': Buffer.from(bytesOf(HOURS)).toString('base64'),
      },
    });

    const hoursOnly = parsedLine(
      onlyLine(
        await pack(['--dir', DIR], async () => folder({ 'oeffnungszeiten.csv': ok(HOURS) })),
      ),
    );
    const files =
      typeof hoursOnly === 'object' && hoursOnly !== null && 'files' in hoursOnly
        ? hoursOnly.files
        : undefined;
    expect(Object.keys(files ?? {}).sort()).toEqual([
      'extras.csv',
      'gerichte.csv',
      'kategorien.csv',
      'oeffnungszeiten.csv',
      'pflichtauswahl.csv',
      'restaurant.csv',
    ]);
  });
});

describe('runOnboardPack — what stops it', () => {
  it('answers a wrong call with the usage on stderr and writes no line', async () => {
    for (const argv of [
      [],
      ['--dir'],
      ['--dir', ''],
      ['--dir', DIR, '--dir', DIR],
      ['--dir', DIR, '--apply'],
      ['--dir', DIR, '--stdin'],
      ['--dir', DIR, 'extra'],
      [DIR],
    ]) {
      const r = await pack(argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.outs, argv.join(' ')).toEqual([]);
      expect(r.errs.join('\n'), argv.join(' ')).toMatch(/--dir/);
      expect(r.folders, argv.join(' ')).toEqual([]);
    }
  });

  // Im Betreiber-Container gibt es kein pnpm; dort liest `onboard.ts --stdin`, gestartet über node.
  it('names onboard.ts --stdin in the container as the reader of the line, not a pnpm command', async () => {
    const usage = (await pack([])).errs.join('\n');
    expect(usage).toContain('onboard.ts --stdin');
    expect(usage).toContain('Betreiber-Container');
    expect(usage).toContain('docs/entwicklung.md');
    expect(usage).not.toMatch(/pnpm (--silent )?onboard --stdin/);
  });

  // Auf einem Terminal stünden die Kundendaten im Verlauf des Terminals; die Zeile gehört nur in eine Leitung.
  it('writes no line onto a terminal and does not even read the folder', async () => {
    const r = await pack(['--dir', DIR], async () => folder(), true);
    expect(r.code).toBe(2);
    expect(r.outs).toEqual([]);
    expect(r.folders).toEqual([]);
    const text = r.errs.join('\n');
    expect(text).toMatch(/Terminal/);
    expect(text).toContain('pnpm --silent onboard:pack --dir <Kunden-Ordner> |');
    expect(text).toContain('Die Zeile trägt die Kundendaten und gehört nur in eine Pipe');
    expect(text).toContain('onboard.ts --stdin');
    expect(text).toContain('docs/entwicklung.md');
    expect(text).toContain('Keine Zeile geschrieben.');
    expect(text).not.toMatch(/pnpm (--silent )?onboard --stdin/);
    expect(text).not.toContain('geheimordner');
  });

  it('stops when the folder is missing, without naming its path and without a line', async () => {
    const r = await pack(['--dir', DIR], async () => ({ kind: 'dir_missing' }));
    expect(r.code).toBe(1);
    expect(r.outs).toEqual([]);
    expect(r.errs.join('\n')).toMatch(/Ordner/);
    expect(r.errs.join('\n')).not.toContain('geheimordner');
  });

  it('stops at a file that is too large or unreadable, names the file and writes no line', async () => {
    for (const entry of [{ kind: 'too_large' }, { kind: 'unreadable' }] as const) {
      for (const name of ['restaurant.csv', 'gerichte.csv', 'extras.csv'] as const) {
        const files: Partial<Files> = { [name]: entry };
        const r = await pack(['--dir', DIR], async () => folder(files));
        expect(r.code, `${name} ${entry.kind}`).toBe(1);
        expect(r.outs, `${name} ${entry.kind}`).toEqual([]);
        expect(r.errs.join('\n'), `${name} ${entry.kind}`).toContain(name);
        const all = r.errs.join('\n');
        for (const secret of ['geheimordner', 'Testlokal Pack', 'Käsespätzle', 'Testsoße']) {
          expect(all, secret).not.toContain(secret);
        }
      }
    }
  });

  it('stops at delivery zones or opening hours that are too large or unreadable, names the file and writes no line', async () => {
    for (const entry of [{ kind: 'too_large' }, { kind: 'unreadable' }] as const) {
      for (const name of ['lieferzonen.csv', 'oeffnungszeiten.csv'] as const) {
        const files: Partial<Files> = {
          'lieferzonen.csv': ok(ZONES),
          'oeffnungszeiten.csv': ok(HOURS),
          [name]: entry,
        };
        const r = await pack(['--dir', DIR], async () => folder(files));
        expect(r.code, `${name} ${entry.kind}`).toBe(1);
        expect(r.outs, `${name} ${entry.kind}`).toEqual([]);
        expect(r.errs.join('\n'), `${name} ${entry.kind}`).toContain(name);
        const all = r.errs.join('\n');
        for (const secret of ['geheimordner', 'Testviertel', '99999', 'Montag']) {
          expect(all, secret).not.toContain(secret);
        }
      }
    }
  });
});

// Der Befehl ist über pnpm erreichbar, zeigt auf das Skript in apps/api/ops und läuft ohne Umgebungsdatei: Er wird
// auf dem Rechner des Betreibers gestartet, wo es keine `.env` des Servers gibt.
describe('pnpm onboard:pack', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));

  it('is a script of the root package that needs no environment file', () => {
    const pkg: unknown = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
    const scripts =
      typeof pkg === 'object' && pkg !== null && 'scripts' in pkg ? pkg.scripts : undefined;
    const script =
      typeof scripts === 'object' && scripts !== null && 'onboard:pack' in scripts
        ? scripts['onboard:pack']
        : undefined;
    expect(script).toEqual(expect.stringContaining('apps/api/ops/onboard-pack.ts'));
    expect(script).not.toEqual(expect.stringContaining('--env-file'));
    expect(existsSync(`${root}apps/api/ops/onboard-pack.ts`)).toBe(true);
  });

  // Der Packer braucht keine Datenbank. Lädt er ihr Paket trotzdem, dauert jeder Start mehr als doppelt so lang.
  it('loads no database package, followed through every file it imports', () => {
    const ops = `${root}apps/api/ops/`;
    const seen = new Set<string>();
    const packages = new Set<string>();
    const open = ['onboard-pack.ts'];
    for (let file = open.pop(); file !== undefined; file = open.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      const source = readFileSync(`${ops}${file}`, 'utf8');
      for (const [, target] of source.matchAll(/(?:from|import)\s+'([^']+)'/g)) {
        if (target === undefined) continue;
        if (target.startsWith('./')) open.push(target.slice(2).replace(/\.js$/, '.ts'));
        else packages.add(target);
      }
    }
    expect(seen.size).toBeGreaterThan(1);
    expect([...packages].filter((name) => name.startsWith('@fluvo/db'))).toEqual([]);
  });
});

// Ein Ordner, über Packer und Leser geschickt, ist Byte für Byte derselbe wie von der Platte gelesen.
describe('onboard:pack and onboard --stdin round trip', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fluvo-onboard-pack-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function packed(): Promise<string> {
    return onlyLine(await pack(['--dir', dir], readCustomerFolder));
  }

  it('gives the same folder as reading it from disk, with umlauts, BOM and a missing optional file', async () => {
    const bom = [0xef, 0xbb, 0xbf];
    await writeFile(join(dir, 'restaurant.csv'), restaurantCsv('Testlokal Grüße (erfunden)'));
    await writeFile(
      join(dir, 'kategorien.csv'),
      new Uint8Array([...bom, ...bytesOf('Kategorie;Hinweis\r\nSpätzle;Größe ändern\r\n')]),
    );
    await writeFile(join(dir, 'gerichte.csv'), 'Kategorie,Name\nSpätzle,Käsespätzle (erfunden)\n');
    await writeFile(join(dir, 'pflichtauswahl.csv'), '');

    const line = await packed();
    // Wie Windows PowerShell 5.1 sie weiterreicht: mit Byte-Order-Mark davor und CRLF danach, in kleinen Stücken.
    const whole = new Uint8Array([...bom, ...bytesOf(`${line}\r\n`)]);
    const parts: Uint8Array[] = [];
    for (let at = 0; at < whole.byteLength; at += 5) parts.push(whole.subarray(at, at + 5));

    const fromStream = await readCustomerFolderStream(chunks(parts), NO_WAIT);
    const fromDisk = await readCustomerFolder(dir);
    expect(fromStream.kind).toBe('ok');
    expect(comparable(fromStream)).toEqual(comparable(fromDisk));
    if (fromStream.kind === 'ok')
      expect(fromStream.files['extras.csv']).toEqual({ kind: 'missing' });
  });

  it('gives the same seven files as on disk, with delivery zones and opening hours', async () => {
    const bom = [0xef, 0xbb, 0xbf];
    const written: Readonly<Record<string, Uint8Array>> = {
      'restaurant.csv': restaurantCsv('Testlokal Sieben (erfunden)'),
      'kategorien.csv': bytesOf(templateText('kategorien.csv')),
      'gerichte.csv': bytesOf(templateText('gerichte.csv')),
      'extras.csv': bytesOf(templateText('extras.csv')),
      'pflichtauswahl.csv': bytesOf(templateText('pflichtauswahl.csv')),
      'lieferzonen.csv': new Uint8Array([...bom, ...bytesOf(ZONES)]),
      'oeffnungszeiten.csv': bytesOf('Tag,Von,Bis\nSamstag,12:00,23:30\n'),
    };
    for (const [name, bytes] of Object.entries(written)) await writeFile(join(dir, name), bytes);

    const line = await packed();
    const whole = new Uint8Array([...bom, ...bytesOf(`${line}\r\n`)]);
    const parts: Uint8Array[] = [];
    for (let at = 0; at < whole.byteLength; at += 4096) parts.push(whole.subarray(at, at + 4096));
    const fromStream = await readCustomerFolderStream(chunks(parts), NO_WAIT);

    expect(comparable(fromStream)).toEqual(
      Object.fromEntries(
        Object.entries(written).map(([name, bytes]) => [name, { kind: 'ok', bytes: [...bytes] }]),
      ),
    );
    expect(comparable(fromStream)).toEqual(comparable(await readCustomerFolder(dir)));
  });

  it('gives the same folder for the menu template of the repository', async () => {
    await writeFile(join(dir, 'restaurant.csv'), restaurantCsv());
    for (const sheet of ImportSheetSchema.options) {
      await writeFile(join(dir, sheet), templateText(sheet));
    }
    const fromStream = await readCustomerFolderStream(chunks([await packed(), '\n']), NO_WAIT);
    expect(comparable(fromStream)).toEqual(comparable(await readCustomerFolder(dir)));
  });

  it('gives the same dry run of pnpm onboard as reading the folder directly', async () => {
    await writeFile(join(dir, 'restaurant.csv'), restaurantCsv());
    for (const sheet of ImportSheetSchema.options) {
      await writeFile(join(dir, sheet), templateText(sheet));
    }
    const line = await packed();

    const notTouched = (): never => {
      throw new Error('ein Probelauf berührt keine Datenbank');
    };
    async function dryRun(argv: readonly string[]): Promise<{ code: number; text: string }> {
      const lines: string[] = [];
      const ports: OnboardPorts = {
        readFolder: readCustomerFolder,
        readStream: () => readCustomerFolderStream(chunks([line, '\r\n']), NO_WAIT),
        stdinIsInteractive: () => false,
        readTenant: notTouched,
        assertRuntimeEnv: notTouched,
        pingRuntime: notTouched,
        openConnection: notTouched,
        createTenant: notTouched,
        createInvitation: notTouched,
        isDatabaseRejection: () => false,
        importMenu: notTouched,
        readOwnerAccess: notTouched,
        menuIsEmpty: notTouched,
        findSameTenants: notTouched,
      };
      const code = await runOnboard(
        argv,
        { PGHOST: 'localhost' },
        ports,
        {
          now: () => new Date('2026-11-20T09:00:00.000Z'),
          newId: notTouched,
          randomBytes: notTouched,
        },
        {
          out: (text) => {
            lines.push(`out:${text}`);
          },
          err: (text) => {
            lines.push(`err:${text}`);
          },
        },
      );
      return { code, text: lines.join('\n') };
    }

    const fromDir = await dryRun(['--dir', dir]);
    expect(fromDir.code).toBe(0);
    expect(await dryRun(['--stdin'])).toEqual(fromDir);
  });
});

// Endet ssh früh, kann die Zeile nicht ganz auf stdout ankommen (EPIPE). Der Packer meldet das selbst und endet mit 1,
// statt an einer unbehandelten Ausnahme zu enden, deren Ausgang vom Zufall abhinge.
describe('pnpm onboard:pack when stdout breaks off', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  // Der Kindprozess lädt über den TypeScript-Lader einige hundert Module aus den Quellen, bevor er schreibt. Allein
  // dauert das rund zwei Sekunden, neben den übrigen Tests ein Vielfaches davon; die allgemeine Grenze von 20 s
  // reichte unter voller Last nicht. Endet der Kindprozess gar nicht, wird der Test an dieser Grenze rot.
  const CHILD_RUN_TIMEOUT_MS = 60_000;

  it(
    'ends with 1 and its own message when the reader of the pipe is gone',
    async () => {
      const child = spawn(
        process.execPath,
        [
          '--import',
          './apps/api/demo/enable-ts.mjs',
          'apps/api/ops/onboard-pack.ts',
          '--dir',
          'docs/vorlagen/speisekarte-import',
        ],
        { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      // Ein hängender Kindprozess soll den Lauf nicht überdauern, wenn der Test an der Grenze scheitert.
      onTestFinished(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      });
      // Wie ein ssh, das vor dem Packer endet: Die Leitung hat keinen Leser mehr.
      child.stdout.destroy();
      const errs: Buffer[] = [];
      child.stderr.on('data', (chunk: Buffer) => {
        errs.push(chunk);
      });
      const code = await new Promise<number | null>((resolve) => {
        child.on('close', resolve);
      });
      const text = Buffer.concat(errs).toString('utf8');
      expect(code, text).toBe(1);
      expect(text).toMatch(/Die Zeile kam nicht vollständig auf stdout an/);
      expect(text).not.toMatch(/Unhandled|at \w+ \(/);
    },
    CHILD_RUN_TIMEOUT_MS,
  );
});
