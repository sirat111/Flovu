import { describe, expect, it } from 'vitest';
// Kein stiller Rückfall auf die Test-DB (security.md: Umgebung einmal beim Start mit Zod prüfen).
// `resolvePoolConfig` nimmt eine Umgebung als Argument (testbar, unabhängig von der echten Prozess-
// umgebung). Defaults NUR mit Testkennzeichen (VITEST / NODE_ENV=test); sonst müssen Werte da sein.
// Rot zuerst, solange `resolvePoolConfig` nicht existiert.
import { resolvePoolConfig } from '../src/pool.js';

describe('resolvePoolConfig', () => {
  it('fails loudly without variables and without a test marker — no secret values in the message', () => {
    let message = '';
    try {
      // Ein Passwortwert ist gesetzt, Pflichtfelder fehlen: die Meldung nennt die fehlenden
      // Variablennamen, darf aber den Passwort-WERT nicht enthalten (Feldname darf vorkommen).
      resolvePoolConfig({ FLUVO_APP_PASSWORD: 'super-secret-value' });
      throw new Error('should have thrown');
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/PGHOST/);
    expect(message).toMatch(/PGDATABASE/);
    expect(message).not.toContain('super-secret-value');
  });

  it('uses safe local defaults when the test marker is present (VITEST)', () => {
    const cfg = resolvePoolConfig({ VITEST: 'true' });
    expect(cfg.database).toBe('fluvo_test');
    expect(cfg.host).toBe('localhost');
  });

  it('uses safe local defaults when NODE_ENV is test', () => {
    const cfg = resolvePoolConfig({ NODE_ENV: 'test' });
    expect(cfg.database).toBe('fluvo_test');
  });

  it('treats VITEST="" or "false" as NOT a test marker (prod path → fails without vars)', () => {
    expect(() => resolvePoolConfig({ VITEST: '' })).toThrow();
    expect(() => resolvePoolConfig({ VITEST: 'false' })).toThrow();
  });

  it('accepts a fully provided production environment (no test marker)', () => {
    const cfg = resolvePoolConfig({
      PGHOST: 'db.internal',
      PGPORT: '5432',
      PGDATABASE: 'fluvo',
      FLUVO_APP_USER: 'fluvo_app',
      FLUVO_APP_PASSWORD: 'secret-value',
    });
    expect(cfg.host).toBe('db.internal');
    expect(cfg.database).toBe('fluvo');
    expect(cfg.user).toBe('fluvo_app');
  });
});
