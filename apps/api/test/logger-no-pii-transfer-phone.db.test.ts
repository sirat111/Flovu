import { randomUUID } from 'node:crypto';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';
import { clockAt } from './helpers/preview-fixture.js';

// Regel 8 fuer die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Sie kann ein privates Handy sein. Beim Setzen,
// Lesen, bei einer Ablehnung (ungueltig, gleich der Hauptnummer) und bei einem Absturz mit der Nummer im Fehlertext
// steht sie in keiner Logzeile — weder wie eingegeben noch als Ziffernfolge. Ein leeres Log bewiese nichts: Der Test
// prueft auch, dass die Anfragen unter dem Routen-Muster geloggt wurden. Erfundene Rufnummern aus dem Bereich
// +49 30 23125 xxx.

const NOW = new Date('2026-12-17T11:00:00.000Z');
const URL = '/api/owner/transfer-phone';
const MAIN = '+49 30 23125 900';
const NUMBER = '+49 30 23125 901';
const INVALID = '+49 30 23125 9x1';
const FORBIDDEN = [
  NUMBER,
  '+493023125901',
  '493023125901',
  '3023125901',
  '23125 901',
  INVALID,
  MAIN,
  '493023125900',
  '3023125900',
  '23125',
];

interface CollectedLog {
  readonly level: string;
  readonly stream: { write(line: string): void };
}

function collectingLog(lines: string[]): CollectedLog {
  return { level: 'debug', stream: { write: (line) => void lines.push(line) } };
}

// Zeitstempel und Antwortdauer sind Zufallsziffern und koennten eine verbotene Ziffernfolge enthalten.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
    .join('\n');
}

describe('owner transfer phone logs no phone number', () => {
  let migrator: DbClient;
  let owner: SessionFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    await runAsTenant(migrator, owner.tenantId, () =>
      migrator.query(`update tenants set phone = $1 where id = $2`, [MAIN, owner.tenantId]),
    );
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('logs setting, reading and both rejections without the number', async () => {
    const lines: string[] = [];
    const app = buildApp({ deps: clockAt(NOW), log: collectingLog(lines) });
    const statuses: number[] = [];
    try {
      for (const payload of [
        { transfer_phone: NUMBER },
        { transfer_phone: INVALID },
        { transfer_phone: '+493023125900' },
      ]) {
        const res = await app.inject({
          method: 'PUT',
          url: URL,
          headers: { cookie: owner.cookie },
          payload,
        });
        statuses.push(res.statusCode);
      }
      const read = await app.inject({ method: 'GET', url: URL, headers: { cookie: owner.cookie } });
      statuses.push(read.statusCode);
    } finally {
      await app.close();
    }

    expect(statuses).toEqual([200, 400, 409, 200]);
    const log = withoutTime(lines);
    // Die Anfragen stehen unter dem Muster der Route im Log; sonst bewiese das Fehlen der Nummer nichts.
    expect(log).toContain(`"route":"${URL}"`);
    for (const value of FORBIDDEN) expect(log).not.toContain(value);
  });

  it('logs a crash on the route without the number from the error text', async () => {
    const lines: string[] = [];
    const crash = `absturz beim Setzen von ${NUMBER}`;
    // Die Uhr wirft mit der Nummer im Text. Sie wirft schon in der Sitzungspruefung vor der Route: Geprueft wird der
    // allgemeine Fehlerweg des Servers fuer einen Text mit der Nummer, nicht ein Fehler im Kern-Befehl selbst.
    const deps = {
      ...clockAt(NOW),
      newId: () => randomUUID(),
      now: (): Date => {
        throw new Error(crash);
      },
    };
    const app = buildApp({ deps, log: collectingLog(lines) });
    let status = 0;
    try {
      const res = await app.inject({
        method: 'PUT',
        url: URL,
        headers: { cookie: owner.cookie },
        payload: { transfer_phone: '+49 30 23125 902' },
      });
      status = res.statusCode;
      expect(searchableFor(res.body, '23125')).not.toContain('23125');
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain(`"route":"${URL}"`);
    expect(status).toBe(500);
    expect(log).not.toContain(crash);
    for (const value of [...FORBIDDEN, '+49 30 23125 902', '3023125902']) {
      expect(log).not.toContain(value);
    }
  });
});
