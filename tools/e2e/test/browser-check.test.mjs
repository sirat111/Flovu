import { describe, expect, it, vi } from 'vitest';
import { checkBrowser } from '../browser-check.mjs';

const MISSING =
  "browserType.launch: Executable doesn't exist at C:\\Users\\someone\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1255\\chrome-win\\headless_shell.exe\n" +
  '╔════════════════════════════════════════╗\n' +
  '║ Looks like Playwright was just updated ║\n' +
  '╚════════════════════════════════════════╝';

describe('checkBrowser', () => {
  it('meldet einen startfähigen Browser als bereit und schließt ihn wieder', async () => {
    const close = vi.fn(async () => {});
    const result = await checkBrowser({ launch: async () => ({ close }), version: '1.65.1' });

    expect(result).toEqual({ ok: true });
    expect(close).toHaveBeenCalledOnce();
  });

  it('nennt bei fehlendem Browser Fassung, Ordner und den Nachlade-Befehl', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error(MISSING);
      },
      version: '1.65.1',
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain('1.65.1');
    expect(result.message).toContain('chromium_headless_shell-1255');
    expect(result.message).toContain('pnpm exec playwright install chromium');
  });

  it('nennt für WebKit dessen Ordner und Nachlade-Befehl', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error(
          "browserType.launch: Executable doesn't exist at /home/someone/.cache/ms-playwright/webkit-2311/pw_run.sh",
        );
      },
      version: '1.65.1',
      browser: 'webkit',
    });

    expect(result.message).toContain('(webkit-2311)');
    expect(result.message).toContain('pnpm exec playwright install webkit');
    expect(result.message).not.toContain('someone');
  });

  it('gibt keinen Pfad mit Benutzerordner aus', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error(MISSING);
      },
      version: '1.65.1',
    });

    expect(result.message).not.toContain('someone');
    expect(result.message).not.toContain('AppData');
  });

  it('meldet einen anderen Startfehler mit seiner ersten Zeile', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error('browserType.launch: Timeout 30000ms exceeded.\nCall log: …');
      },
      version: '1.65.1',
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain('Timeout 30000ms exceeded.');
    expect(result.message).not.toContain('Call log');
  });

  it('entfernt Pfade mit Benutzerordner auch aus anderen Startfehlern', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error(
          'browserType.launch: spawn C:\\Users\\someone\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1255\\chrome-win\\headless_shell.exe EACCES',
        );
      },
      version: '1.65.1',
      homeDir: 'C:\\Users\\someone',
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain('EACCES');
    expect(result.message).not.toContain('someone');
    expect(result.message).not.toContain('AppData');
  });

  it('ersetzt den Benutzerordner auch außerhalb des Browser-Ordners', async () => {
    const result = await checkBrowser({
      launch: async () => {
        throw new Error('browserType.launch: kann /home/someone/tmp/profil nicht anlegen');
      },
      version: '1.65.1',
      homeDir: '/home/someone',
    });

    expect(result.message).not.toContain('someone');
  });

  it('meldet einen Fehler beim Schließen, statt den Browser als bereit zu nehmen', async () => {
    const result = await checkBrowser({
      launch: async () => ({
        close: async () => {
          throw new Error('Target closed');
        },
      }),
      version: '1.65.1',
    });

    expect(result.ok).toBe(false);
    expect(result.message).toContain('Target closed');
  });

  it('behandelt einen Fehler ohne Error-Objekt nicht als bereit', async () => {
    const result = await checkBrowser({
      launch: async () => {
        // Absichtlich kein Error-Objekt: auch das muss als Fehlschlag erkannt werden.
        throw 'kaputt';
      },
      version: '1.65.1',
    });

    expect(result.ok).toBe(false);
  });
});
