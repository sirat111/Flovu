import { describe, expect, it, vi } from 'vitest';
import { createCallbackTicketsApi } from './callback-tickets';
import { createOrdersApi } from './orders';

// Bremst der Server eine Liste (429), nennt das Ergebnis seine Wartezeit, damit das Nachladen sie abwartet. Für die
// Seite bleibt es ein Fehler wie jeder andere.

function throttled(retryAfter?: string) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response('{}', {
        status: 429,
        headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
      }),
    ),
  );
}

describe('Wartezeit einer gebremsten Liste', () => {
  it.each(['open', 'done'] as const)(
    'nennt sie für die Liste „%s“ der Bestellungen',
    async (view) => {
      const api = createOrdersApi(throttled('7'));
      expect(await api.listOrders(view)).toEqual({ status: 'error', retryAfterSeconds: 7 });
    },
  );

  it('nennt sie für die Rückruf-Zettel', async () => {
    const api = createCallbackTicketsApi(throttled('7'));
    expect(await api.getCallbackTickets()).toEqual({ status: 'error', retryAfterSeconds: 7 });
  });

  it('nimmt ohne lesbare Angabe eine Minute', async () => {
    const api = createOrdersApi(throttled());
    expect(await api.listOrders('open')).toEqual({ status: 'error', retryAfterSeconds: 60 });
  });

  it('nennt bei anderen Fehlern keine', async () => {
    const down = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 500 })));
    expect(await createOrdersApi(down).listOrders('open')).toEqual({ status: 'error' });
    expect(await createCallbackTicketsApi(down).getCallbackTickets()).toEqual({ status: 'error' });
  });
});
