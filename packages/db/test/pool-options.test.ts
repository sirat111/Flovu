import { describe, expect, it } from 'vitest';
// Optionen des Verbindungspools als reine Funktion: prüfbar ohne Datenbank. Wartet der Pool auf eine
// freie oder neue Verbindung, gibt er nach fünf Sekunden auf, statt eine Anfrage endlos hängen zu lassen
// — für jeden Weg zur Datenbank (withTenant, Auth-Resolver, Erreichbarkeitsprüfung).
import { poolOptions, resolvePoolConfig } from '../src/pool.js';

describe('poolOptions', () => {
  it('wartet höchstens fünf Sekunden auf eine Verbindung', () => {
    const options = poolOptions(resolvePoolConfig({ VITEST: 'true' }));
    expect(options.connectionTimeoutMillis).toBe(5_000);
  });

  it('übernimmt Zugang, Pool-Größe und die Zeitlimits der Sitzung', () => {
    const options = poolOptions(
      resolvePoolConfig({
        PGHOST: 'db.internal',
        PGPORT: '5433',
        PGDATABASE: 'fluvo',
        FLOVU_APP_USER: 'fluvo_app',
        FLOVU_APP_PASSWORD: 'secret-value',
        FLOVU_PG_POOL_MAX: '3',
        FLOVU_LOCK_TIMEOUT_MS: '4000',
        FLOVU_STATEMENT_TIMEOUT_MS: '12000',
      }),
    );
    expect(options).toEqual({
      host: 'db.internal',
      port: 5433,
      database: 'fluvo',
      user: 'fluvo_app',
      password: 'secret-value',
      max: 3,
      connectionTimeoutMillis: 5_000,
      query_timeout: 17_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      options: '-c lock_timeout=4000 -c statement_timeout=12000',
      ssl: false,
    });
  });

  // `statement_timeout` wirkt nur im Server, `connectionTimeoutMillis` nur beim Holen der Verbindung.
  // Antwortet eine halb offene Verbindung nie (Server eingefroren, Failover, NAT verworfen), bricht
  // erst das Abfrage-Limit im Client ab; danach wird die Verbindung verworfen
  // (connection-discard.db.test.ts). Der Puffer lässt dem Server Vorrang, damit sein eigener Abbruch
  // zuerst greift.
  it('bricht eine Abfrage im Client fünf Sekunden nach dem Server-Limit ab', () => {
    const options = poolOptions(resolvePoolConfig({ VITEST: 'true' }));
    expect(options.query_timeout).toBe(15_000 + 5_000);
  });

  it('rechnet einen eingestellten Puffer auf das Server-Limit auf', () => {
    const options = poolOptions(
      resolvePoolConfig({
        VITEST: 'true',
        FLOVU_STATEMENT_TIMEOUT_MS: '500',
        FLOVU_QUERY_TIMEOUT_BUFFER_MS: '100',
      }),
    );
    expect(options.query_timeout).toBe(600);
  });

  // Der Puffer ist die einzige Stellschraube: das Client-Limit kann so nie vor dem Server-Limit greifen.
  it('lehnt einen Puffer von null ab, damit der Server immer zuerst abbrechen darf', () => {
    expect(() => resolvePoolConfig({ VITEST: 'true', FLOVU_QUERY_TIMEOUT_BUFFER_MS: '0' })).toThrow(
      /FLOVU_QUERY_TIMEOUT_BUFFER_MS/,
    );
  });

  it('hält die Verbindungen mit TCP-Keepalive wach, damit tote Verbindungen auffallen', () => {
    const options = poolOptions(resolvePoolConfig({ VITEST: 'true' }));
    expect(options.keepAlive).toBe(true);
  });

  // Ohne Angabe gilt der Standard des Betriebssystems (oft zwei Stunden) bis zur ersten Probe.
  it('beginnt mit den Keepalive-Proben nach zehn Sekunden Leerlauf', () => {
    const options = poolOptions(resolvePoolConfig({ VITEST: 'true' }));
    expect(options.keepAliveInitialDelayMillis).toBe(10_000);
  });

  it('setzt ohne Angabe keine Pool-Größe', () => {
    const options = poolOptions(resolvePoolConfig({ VITEST: 'true' }));
    expect('max' in options).toBe(false);
  });
});
