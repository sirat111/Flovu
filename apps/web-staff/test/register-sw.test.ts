// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from '../src/pwa/register';

// Verhalten der Service-Worker-Registrierung im (simulierten) Browser: sie darf nie still ausbleiben
// und meldet einen Fehlschlag. jsdom kennt keinen Service Worker, darum wird navigator.serviceWorker
// je Test gesetzt und danach wieder entfernt.

type RegisterFn = (url: string, options?: RegistrationOptions) => Promise<unknown>;

function stubServiceWorker(register: RegisterFn): void {
  Object.defineProperty(navigator, 'serviceWorker', { value: { register }, configurable: true });
}

function setReadyState(state: DocumentReadyState): void {
  Object.defineProperty(document, 'readyState', { value: state, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(document, 'readyState');
  vi.restoreAllMocks();
});

describe('registerServiceWorker', () => {
  it('gibt die Registrierung heraus, damit neue Fassungen erkannt werden können', async () => {
    const registration = { scope: '/' };
    stubServiceWorker(vi.fn<RegisterFn>().mockResolvedValue(registration));
    setReadyState('complete');

    await expect(registerServiceWorker()).resolves.toBe(registration);
  });

  it('gibt die Registrierung auch heraus, wenn erst das Ende des Ladens abgewartet wird', async () => {
    const registration = { scope: '/' };
    stubServiceWorker(vi.fn<RegisterFn>().mockResolvedValue(registration));
    setReadyState('loading');

    const pending = registerServiceWorker();
    window.dispatchEvent(new Event('load'));

    await expect(pending).resolves.toBe(registration);
  });

  it('liefert nach einem Fehlschlag keine Registrierung und meldet ihn', async () => {
    const failure = new Error('registrierung abgelehnt');
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubServiceWorker(vi.fn<RegisterFn>().mockRejectedValue(failure));
    setReadyState('complete');

    await expect(registerServiceWorker()).resolves.toBeNull();
    expect(report).toHaveBeenCalledWith(expect.any(String), failure);
  });

  it('liefert ohne Service Worker keine Registrierung', async () => {
    setReadyState('complete');

    await expect(registerServiceWorker()).resolves.toBeNull();
  });

  it('registriert sofort, wenn die Seite schon fertig geladen ist', () => {
    const register = vi.fn<RegisterFn>().mockResolvedValue({});
    stubServiceWorker(register);
    setReadyState('complete');

    void registerServiceWorker();

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('wartet auf das Ende des Ladens, solange die Seite noch laedt', () => {
    const register = vi.fn<RegisterFn>().mockResolvedValue({});
    stubServiceWorker(register);
    setReadyState('loading');

    void registerServiceWorker();
    expect(register).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('load'));
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('meldet einen Fehlschlag der Registrierung, statt ihn zu verschlucken', async () => {
    const failure = new Error('registrierung abgelehnt');
    const register = vi.fn<RegisterFn>().mockRejectedValue(failure);
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubServiceWorker(register);
    setReadyState('complete');

    void registerServiceWorker();

    await vi.waitFor(() => {
      expect(report).toHaveBeenCalledWith(expect.any(String), failure);
    });
  });

  it('tut nichts, wenn der Browser keinen Service Worker kennt', () => {
    setReadyState('complete');
    expect(() => {
      void registerServiceWorker();
    }).not.toThrow();
  });
});
