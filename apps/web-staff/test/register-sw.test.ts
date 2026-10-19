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
  it('registriert sofort, wenn die Seite schon fertig geladen ist', () => {
    const register = vi.fn<RegisterFn>().mockResolvedValue({});
    stubServiceWorker(register);
    setReadyState('complete');

    registerServiceWorker();

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it('wartet auf das Ende des Ladens, solange die Seite noch laedt', () => {
    const register = vi.fn<RegisterFn>().mockResolvedValue({});
    stubServiceWorker(register);
    setReadyState('loading');

    registerServiceWorker();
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

    registerServiceWorker();

    await vi.waitFor(() => {
      expect(report).toHaveBeenCalledWith(expect.any(String), failure);
    });
  });

  it('tut nichts, wenn der Browser keinen Service Worker kennt', () => {
    setReadyState('complete');
    expect(() => {
      registerServiceWorker();
    }).not.toThrow();
  });
});
