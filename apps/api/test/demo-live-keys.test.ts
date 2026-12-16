import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForDemoKeys, type DemoKeyResult } from '../demo/demo-live-keys.js';

// Eingaben im Terminal des laufenden Vorfuehr-Servers: ein Buchstabe und Enter loest eine Handlung aus. Nichts davon
// darf den Server beenden, auch nicht eine geschlossene Eingabe.

describe('listenForDemoKeys', () => {
  const opened: PassThrough[] = [];
  afterEach(() => {
    for (const input of opened.splice(0)) input.destroy();
  });

  function terminal(order: () => Promise<DemoKeyResult>) {
    const input = new PassThrough();
    opened.push(input);
    const printed: string[] = [];
    const ticket = vi.fn(() => Promise.resolve<DemoKeyResult>({ ok: true }));
    listenForDemoKeys(
      input,
      [
        { key: 'b', label: 'neue KI-Bestellung', run: order },
        { key: 'r', label: 'neuer Rückruf-Zettel', run: ticket },
      ],
      (text) => void printed.push(text),
    );
    return { input, printed, ticket };
  }
  const placed = () => vi.fn(() => Promise.resolve<DemoKeyResult>({ ok: true }));

  it('says in one line what the keys do', () => {
    const { printed } = terminal(placed());
    expect(printed).toEqual([
      'Vorführung: „b“ + Enter = neue KI-Bestellung, „r“ + Enter = neuer Rückruf-Zettel.',
    ]);
  });

  it('runs the action of the key, in any case and with spaces or a Windows line end', async () => {
    const order = placed();
    const { input, printed, ticket } = terminal(order);
    input.write('b\n B \r\nr\n');
    await vi.waitFor(() => expect(printed).toHaveLength(4));
    expect(order).toHaveBeenCalledTimes(2);
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(printed.slice(1).sort()).toEqual([
      'Vorführung: neue KI-Bestellung angelegt.',
      'Vorführung: neue KI-Bestellung angelegt.',
      'Vorführung: neuer Rückruf-Zettel angelegt.',
    ]);
  });

  it('an unknown key repeats the hint, an empty line does nothing', async () => {
    const order = placed();
    const { input, printed, ticket } = terminal(order);
    input.write('\nx\n');
    await vi.waitFor(() => expect(printed).toHaveLength(2));
    expect(printed[1]).toBe(printed[0]);
    expect(order).not.toHaveBeenCalled();
    expect(ticket).not.toHaveBeenCalled();
  });

  it('names the code of a refusal and only the class of an error, and keeps listening', async () => {
    const order = vi
      .fn<() => Promise<DemoKeyResult>>()
      .mockResolvedValueOnce({ ok: false, error: 'closed' })
      .mockRejectedValueOnce(new TypeError('host=geheim'))
      .mockResolvedValueOnce({ ok: true });
    const { input, printed } = terminal(order);
    for (const text of [
      'Vorführung: neue KI-Bestellung nicht angelegt (closed).',
      'Vorführung: neue KI-Bestellung nicht angelegt (TypeError).',
      'Vorführung: neue KI-Bestellung angelegt.',
    ]) {
      input.write('b\n');
      await vi.waitFor(() => expect(printed.at(-1)).toBe(text));
    }
  });

  it('a closed or broken input is no error', async () => {
    const order = placed();
    const closed = terminal(order);
    closed.input.end();
    const broken = terminal(order);
    const gone = new Promise((resolve) => broken.input.once('close', resolve));
    broken.input.destroy(new Error('EIO'));
    await gone;
    expect(order).not.toHaveBeenCalled();
    expect([closed.printed.length, broken.printed.length]).toEqual([1, 1]);
  });
});
