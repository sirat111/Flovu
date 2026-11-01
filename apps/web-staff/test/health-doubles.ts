import { act } from '@testing-library/react';
import type { HealthApi, HealthCheckResult } from '../src/api/health';

// Testdoubles der Erreichbarkeitsprüfung (`GET /api/health`).

// Antwortet sofort mit dem eingestellten Ergebnis; umschaltbar.
export function fakeHealth(initial: HealthCheckResult['status'] = 'unreachable'): {
  readonly api: HealthApi;
  set(next: HealthCheckResult['status']): void;
} {
  let status = initial;
  return {
    api: {
      async check() {
        return { status };
      },
    },
    set: (next) => {
      status = next;
    },
  };
}

// Hängt bis zur Freigabe: die Verbindung bleibt so lange auf „wird geprüft“.
export function heldHealth(): {
  readonly api: HealthApi;
  answer(status: HealthCheckResult['status']): Promise<void>;
} {
  const waiting: ((result: HealthCheckResult) => void)[] = [];
  return {
    api: {
      check() {
        return new Promise<HealthCheckResult>((resolve) => {
          waiting.push(resolve);
        });
      },
    },
    answer: async (status) => {
      await act(async () => {
        for (const resolve of waiting.splice(0)) resolve({ status });
        await Promise.resolve();
      });
    },
  };
}
