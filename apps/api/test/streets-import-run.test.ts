import { MaintenanceSetupError, MissingRowCountError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { runStreetsImport, type StreetsImportPorts } from '../ops/run-streets-import.js';

// Ablauf von `pnpm streets:import` ohne Datenbank (Muster ADR 0026): Datei, Umgebung, Verbindung, Import und die
// Pruefung der Lieferzonen werden am Rand ersetzt.
//
// - Ohne `--apply` ein Probelauf: Er liest nur die Datei und oeffnet keine Verbindung. Er meldet Zeilen, Zahl der
//   PLZ, Dubletten in der Datei und kaputte Zeilen (hoechstens 20 gezeigt, dazu die Gesamtzahl).
// - Mit `--apply` spielt er die Strassen als Import-Rolle ein (ADR 0029), alles oder nichts; ein zweiter Lauf sagt
//   „0 neu, alle schon vorhanden".
// - Mit `--tenant` meldet er die PLZ, fuer die das Restaurant keine Lieferzone hat (dort gibt es keine Vorschlaege);
//   ohne `--tenant` sagt er „Lieferzonen nicht geprueft".
// - Ausgegeben werden nur PLZ und Zahlen, nie Strassen, Orte oder der Pfad der Datei; ueber Fehler nur Klasse und
//   SQLSTATE.
//
// Erfundene Strassen, Orte, Pfade und IDs.

const FILE = 'strassen-geheimlokal-erfunden.csv';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const ENV = { PGHOST: 'localhost' };

const STREET = 'Teststraße Unsichtbar (erfunden)';
const CITY = 'Testort Geheim (erfunden)';
const HEADER = 'street,city,district,postal_code';

// Vier Zeilen, zwei PLZ, zwei Dubletten (Abkuerzung „Str." und Leerzeichen in der PLZ zaehlen wie beim Import nicht).
const VALID_CSV = [
  HEADER,
  `${STREET},${CITY},,10115`,
  `Teststr. Unsichtbar (erfunden),${CITY},,10115`,
  `Ringweg Unsichtbar (erfunden),${CITY},,10117`,
  `Ringweg Unsichtbar (erfunden),${CITY},,10 117`,
].join('\n');

function brokenCsv(count: number): string {
  return [
    HEADER,
    `${STREET},${CITY},,10115`,
    ...Array.from({ length: count }, () => `${STREET},${CITY},,`),
  ].join('\n');
}

const FAKE_DB_TEXT = `could not insert row ${STREET}, ${CITY}`;

type Source = Awaited<ReturnType<StreetsImportPorts['readSource']>>;

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
}

async function run(
  argv: readonly string[],
  overrides: Partial<StreetsImportPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
  source: Source = { kind: 'ok', text: VALID_CSV },
): Promise<Run> {
  const steps: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const client = {
    query: async () => ({ rowCount: 0 }),
  };
  const ports: StreetsImportPorts = {
    readSource: async (file) => {
      steps.push(`readSource:${file}`);
      return source;
    },
    assertRuntimeEnv: () => {
      steps.push('assertRuntimeEnv');
    },
    checkZones: async (tenantId, postalCodes) => {
      steps.push(`checkZones:${tenantId}:${postalCodes.join(',')}`);
      return { ok: true, withoutZone: ['10117'] };
    },
    openConnection: async () => {
      steps.push('openConnection');
      return {
        client,
        close: async () => {
          steps.push('close');
        },
      };
    },
    importStreetRows: async (_client, rows) => {
      steps.push(`importStreetRows:${rows.length}`);
      return { inserted: 2, skipped: 2 };
    },
    stdinIsInteractive: () => false,
    isDatabaseRejection: (error) => error instanceof Error && 'code' in error,
    ...overrides,
  };
  const code = await runStreetsImport(argv, env, ports, {
    out: (text) => {
      out.push(text);
    },
    err: (text) => {
      err.push(text);
    },
  });
  return { code, out: out.join('\n'), err: err.join('\n'), steps };
}

function expectNoValues(r: Run): void {
  for (const text of [r.out, r.err]) {
    expect(text).not.toContain('Unsichtbar');
    expect(text).not.toContain('Teststra');
    expect(text).not.toContain('Ringweg');
    expect(text).not.toContain('Testort');
    expect(text).not.toContain(FILE);
  }
}

const dbSteps = (r: Run) => r.steps.filter((s) => !s.startsWith('readSource'));

describe('runStreetsImport: dry run', () => {
  it('reads only the file, opens no connection and reports rows, postal codes and duplicates', async () => {
    const r = await run(['--file', FILE]);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([`readSource:${FILE}`]);
    expect(r.out).toMatch(/^Zeilen\s+4$/m);
    expect(r.out).toMatch(/^PLZ\s+2\b/m);
    expect(r.out).toMatch(/^Dubletten\s+2$/m);
    expect(r.out).toMatch(/Probelauf/);
    expect(r.out).toMatch(/nichts geschrieben/);
    expect(r.err).toBe('');
  });

  it('says that the delivery zones were not checked', async () => {
    const r = await run(['--file', FILE]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Lieferzonen nicht geprüft');
    expect(dbSteps(r)).toEqual([]);
  });

  it('with --tenant but without --apply says plainly that --tenant only works with --apply', async () => {
    const r = await run(['--file', FILE, '--tenant', TENANT_ID]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('--tenant wirkt nur mit --apply; Lieferzonen nicht geprüft');
    expect(dbSteps(r)).toEqual([]);
  });

  it('lists at most 20 postal codes and names how many more there are', async () => {
    const codes = Array.from({ length: 25 }, (_, i) => String(98600 + i));
    const csv = [HEADER, ...codes.map((code) => `${STREET},${CITY},,${code}`)].join('\n');
    const r = await run(['--file', FILE], {}, ENV, { kind: 'ok', text: csv });
    expect(r.out).toMatch(
      new RegExp(`^PLZ\\s+25 \\(${codes.slice(0, 20).join(', ')} und 5 weitere\\)$`, 'm'),
    );
  });

  it('lists all postal codes up to 20', async () => {
    const codes = Array.from({ length: 20 }, (_, i) => String(98600 + i));
    const csv = [HEADER, ...codes.map((code) => `${STREET},${CITY},,${code}`)].join('\n');
    const r = await run(['--file', FILE], {}, ENV, { kind: 'ok', text: csv });
    expect(r.out).toMatch(new RegExp(`^PLZ\\s+20 \\(${codes.join(', ')}\\)$`, 'm'));
  });

  it('runs in a test environment, because it touches no database', async () => {
    const r = await run(['--file', FILE], {}, { ...ENV, VITEST: 'true' });
    expect(r.code).toBe(0);
    expect(dbSteps(r)).toEqual([]);
  });

  it('reads from stdin for -', async () => {
    const r = await run(['--file', '-']);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readSource:-']);
  });

  it('never names a street, a place or the file path', async () => {
    expectNoValues(await run(['--file', FILE]));
  });

  it('with - and no pipe stops at once as a wrong call instead of waiting for input', async () => {
    const r = await run(['--file', '-'], { stdinIsInteractive: () => true });
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Pipe/);
    expect(r.steps).toEqual([]);
  });

  it('a waiting terminal does not matter when the file is named', async () => {
    const r = await run(['--file', FILE], { stdinIsInteractive: () => true });
    expect(r.code).toBe(0);
  });
});

describe('runStreetsImport: file with the header only', () => {
  const headerOnly = { kind: 'ok', text: `${HEADER}\n` } as const;

  it('the dry run says the file holds no streets and fails', async () => {
    const r = await run(['--file', FILE], {}, ENV, headerOnly);
    expect(r.code).toBe(1);
    expect(`${r.out}\n${r.err}`).toContain('Datei enthält keine Straßen');
  });

  it('with --apply touches nothing and fails', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {}, ENV, headerOnly);
    expect(r.code).toBe(1);
    expect(`${r.out}\n${r.err}`).toContain('Datei enthält keine Straßen');
    expect(`${r.out}\n${r.err}`).toMatch(/[Nn]ichts geschrieben/);
    expect(dbSteps(r)).toEqual([]);
  });
});

describe('runStreetsImport: broken file', () => {
  it('lists every broken row with line and field, without values, and fails', async () => {
    const r = await run(['--file', FILE], {}, ENV, { kind: 'ok', text: brokenCsv(2) });
    expect(r.code).toBe(1);
    const all = `${r.out}\n${r.err}`;
    expect(all).toMatch(/Zeile 3\b.*postal_code/);
    expect(all).toMatch(/Zeile 4\b.*postal_code/);
    expect(all).toMatch(/[Nn]ichts geschrieben/);
    expectNoValues(r);
  });

  it('shows at most 20 broken rows and the total', async () => {
    const r = await run(['--file', FILE], {}, ENV, { kind: 'ok', text: brokenCsv(25) });
    expect(r.code).toBe(1);
    const all = `${r.out}\n${r.err}`;
    expect(all.match(/Zeile \d+/g)).toHaveLength(20);
    expect(all).toMatch(/[Ff]ehlerhafte Zeilen\s+25\b/);
    expect(all).toMatch(/20 gezeigt/);
  });

  it('with --apply writes nothing and opens no connection', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {}, ENV, {
      kind: 'ok',
      text: brokenCsv(1),
    });
    expect(r.code).not.toBe(0);
    expect(dbSteps(r)).toEqual([]);
    expect(`${r.out}\n${r.err}`).toMatch(/[Nn]ichts geschrieben/);
  });

  it('names a wrong header as line 1 with the expected header', async () => {
    const r = await run(['--file', FILE, '--apply'], {}, ENV, {
      kind: 'ok',
      text: `strasse,ort,ortsteil,plz\n${STREET},${CITY},,10115\n`,
    });
    expect(r.code).toBe(1);
    const all = `${r.out}\n${r.err}`;
    expect(all).toContain('Zeile 1');
    expect(all).toContain(HEADER);
    expect(dbSteps(r)).toEqual([]);
  });
});

describe('runStreetsImport: the file cannot be read', () => {
  it.each([
    [{ kind: 'missing' } as const, /nicht gefunden/],
    [{ kind: 'too_large' } as const, /größer als 20 MB/],
    [{ kind: 'unreadable' } as const, /lässt sich nicht lesen/],
    [{ kind: 'changed' } as const, /beim Lesen geändert/],
    [{ kind: 'not_utf8' } as const, /UTF-8/],
  ])('%o: stops before anything else and never names the path', async (source, message) => {
    const r = await run(['--file', FILE, '--apply'], {}, ENV, source);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(message);
    expect(dbSteps(r)).toEqual([]);
    expectNoValues(r);
  });
});

describe('runStreetsImport: --apply', () => {
  it('imports the file over the import connection and closes it', async () => {
    const r = await run(['--file', FILE, '--apply']);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      `readSource:${FILE}`,
      'openConnection',
      'importStreetRows:4',
      'close',
    ]);
    expect(r.out).toMatch(/\b2 neu\b/);
    expect(r.out).toContain('Lieferzonen nicht geprüft');
    expect(r.err).toBe('');
    expectNoValues(r);
  });

  it('says so when everything was there already', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => ({ inserted: 0, skipped: 4 }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toContain('0 neu, alle schon vorhanden');
  });

  it('with --tenant checks the zones as runtime role before writing and names the postal codes without a zone', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID]);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      `readSource:${FILE}`,
      'assertRuntimeEnv',
      `checkZones:${TENANT_ID}:10115,10117`,
      'openConnection',
      'importStreetRows:4',
      'close',
    ]);
    expect(r.out).toMatch(/^Ohne Lieferzone\s+10117\b/m);
    expect(r.out).not.toMatch(/^Ohne Lieferzone.*10115/m);
    expect(r.out).not.toContain('Lieferzonen nicht geprüft');
    expectNoValues(r);
  });

  it('with --tenant says when every postal code has a zone', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {
      checkZones: async () => ({ ok: true, withoutZone: [] }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^Ohne Lieferzone\s+keine\b/m);
  });

  it('writes nothing when there is no restaurant under the tenant id', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {
      checkZones: async () => ({ ok: false, error: 'tenant_not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/kein Restaurant/);
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expect(r.steps).not.toContain('openConnection');
  });

  it('writes nothing when the zones cannot be read, and names class and SQLSTATE only', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {
      checkZones: async () => {
        throw Object.assign(new Error(FAKE_DB_TEXT), { code: '40001' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('40001');
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expect(r.steps).not.toContain('openConnection');
    expectNoValues(r);
  });

  it('stops before the zones when the runtime environment is invalid', async () => {
    const r = await run(['--file', FILE, '--apply', '--tenant', TENANT_ID], {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLUVO_APP_PASSWORD)');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('FLUVO_APP_PASSWORD');
    expect(dbSteps(r)).toEqual([]);
  });

  it('needs no runtime role without --tenant', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLUVO_APP_PASSWORD)');
      },
    });
    expect(r.code).toBe(0);
  });

  it('refuses to write in a test environment and touches nothing', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, VITEST: '1' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      for (const argv of [
        ['--file', FILE, '--apply'],
        ['--file', FILE, '--apply', '--tenant', TENANT_ID],
      ]) {
        const r = await run(argv, {}, env);
        expect(r.code).toBe(1);
        expect(dbSteps(r)).toEqual([]);
        expect(r.err).toMatch(/Testumgebung/);
      }
    }
  });

  it('reports a connection that cannot be opened with its fixed text, and writes nothing', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      openConnection: async () => {
        throw new MaintenanceSetupError('Datenbank nicht erreichbar (ECONNREFUSED)');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('ECONNREFUSED');
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expect(r.steps.some((s) => s.startsWith('importStreetRows'))).toBe(false);
  });

  it('a refused write permission (42501) gets a fixed message pointing at ADR 0029', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => {
        throw Object.assign(new Error(`permission denied for table streets: ${FAKE_DB_TEXT}`), {
          code: '42501',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('42501');
    expect(r.err).toContain('ADR 0029');
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expect(r.err).not.toContain('permission denied');
    expect(r.steps).toContain('close');
    expectNoValues(r);
  });

  it('another refusal of the database names class and SQLSTATE and says nothing was written', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => {
        throw Object.assign(new Error(FAKE_DB_TEXT), { code: '57014' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('57014');
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expectNoValues(r);
  });

  it('an unclear outcome says the command can be repeated, without the error text', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => {
        throw new Error(FAKE_DB_TEXT);
      },
      isDatabaseRejection: () => false,
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/[Aa]usgang unklar/);
    expect(r.err).toMatch(/wiederhol/);
    expectNoValues(r);
  });

  it('an answer without a row count was rolled back: nothing written, no unclear outcome', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => {
        throw new MissingRowCountError();
      },
      isDatabaseRejection: () => false,
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/[Nn]ichts geschrieben/);
    expect(r.err).not.toMatch(/[Aa]usgang unklar/);
    expect(r.steps).toContain('close');
  });

  it('a thrown text never reaches the output', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      importStreetRows: async () => {
        // Absichtlich kein Error-Objekt.
        throw FAKE_DB_TEXT;
      },
      isDatabaseRejection: () => false,
    });
    expect(r.code).toBe(1);
    expectNoValues(r);
  });

  it('a failing close does not hide the result', async () => {
    const r = await run(['--file', FILE, '--apply'], {
      openConnection: async () => ({
        client: { query: async () => ({ rowCount: 0 }) },
        close: async () => {
          throw Object.assign(new Error(FAKE_DB_TEXT), { code: '08006' });
        },
      }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/\b2 neu\b/);
    expect(r.err).toMatch(/nicht sauber geschlossen/);
    expectNoValues(r);
  });
});

describe('runStreetsImport: wrong call and host', () => {
  it('answers a wrong call with the usage and touches nothing', async () => {
    const r = await run(['--file', FILE, '--force']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Aufruf:');
    expect(r.steps).toEqual([]);
  });

  it('names an invalid tenant switch without its value', async () => {
    const r = await run(['--file', FILE, '--tenant', 'Erika Beispielfrau (erfunden)']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.err).not.toContain('Beispielfrau');
    expect(r.steps).toEqual([]);
  });

  it('refuses a remote host before touching anything', async () => {
    const r = await run(['--file', FILE, '--apply'], {}, { PGHOST: 'db.example.invalid' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toMatch(/auf diesem Rechner/);
  });

  it('runs against the host db inside the server container', async () => {
    const r = await run(
      ['--file', '-', '--apply'],
      {},
      {
        PGHOST: 'db',
        FLUVO_OPS_CONTEXT: 'server-container',
      },
    );
    expect(r.code).toBe(0);
    expect(r.steps).toContain('importStreetRows:4');
  });

  it('refuses an unknown context and names only the variable', async () => {
    const r = await run(
      ['--file', FILE],
      {},
      { PGHOST: 'localhost', FLUVO_OPS_CONTEXT: 'server-erfunden' },
    );
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('FLUVO_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});
