import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLateModule, inTime, PART_LIMIT_MS } from './late-module';

// Lader eines Programmteils, der erst nach dem Start kommt. Der Zustand ist nach dem Laden sofort lesbar: Nur so öffnet
// eine Seite im selben Zug wie der Tipp.

function pending<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((onOk, onFail) => {
    resolve = onOk;
    reject = onFail;
  });
  return { promise, resolve, reject };
}

describe('createLateModule', () => {
  it('lädt erst auf Ruf und gibt den Teil danach ohne Warten heraus', async () => {
    const load = vi.fn(() => Promise.resolve('seite'));
    const late = createLateModule(load, vi.fn());
    expect(load).not.toHaveBeenCalled();
    expect(late.getState()).toEqual({ kind: 'loading' });

    await late.load();

    expect(late.getState()).toEqual({ kind: 'ready', module: 'seite' });
  });

  it('lädt genau einmal, auch bei gleichzeitigen und späteren Rufen', async () => {
    const answer = pending<string>();
    const load = vi.fn(() => answer.promise);
    const late = createLateModule(load, vi.fn());
    const calls = [late.load(), late.load()];
    answer.resolve('seite');
    await Promise.all(calls);
    await late.load();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('meldet ein Scheitern, wirft nicht und versucht es beim nächsten Ruf neu', async () => {
    const failure = new TypeError('Failed to fetch dynamically imported module');
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValue('seite');
    const report = vi.fn();
    const late = createLateModule(load, report);

    await late.load();
    expect(late.getState()).toEqual({ kind: 'failed' });
    expect(report).toHaveBeenCalledExactlyOnceWith(failure);

    const again = late.load();
    expect(late.getState()).toEqual({ kind: 'loading' });
    await again;
    expect(late.getState()).toEqual({ kind: 'ready', module: 'seite' });
  });

  it('fängt auch einen Lader, der sofort wirft, und versucht es danach neu', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(() => {
        throw new Error('sofort');
      })
      .mockResolvedValue('seite');
    const late = createLateModule(load, vi.fn());
    await late.load();
    expect(late.getState()).toEqual({ kind: 'failed' });
    await late.load();
    expect(late.getState()).toEqual({ kind: 'ready', module: 'seite' });
  });

  it('sagt jeden Wechsel an und hält den Zustand dazwischen gleich', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('weg'))
      .mockResolvedValue('seite');
    const late = createLateModule(load, vi.fn());
    const seen: string[] = [];
    const stop = late.subscribe(() => seen.push(late.getState().kind));
    await late.load();
    await late.load();
    expect(seen).toEqual(['failed', 'loading', 'ready']);
    expect(late.getState()).toBe(late.getState());

    stop();
    await late.load();
    expect(seen).toHaveLength(3);
  });
});

// Hängt das WLAN, endet ein Import erst nach Minuten; solange stünde „Einen Moment…“ da, ohne Ausweg.
describe('Zeitlimit beim Nachladen', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gilt nach der Frist als gescheitert und ist gemeldet; der nächste Ruf versucht es neu', async () => {
    vi.useFakeTimers();
    const hanging = pending<string>();
    const load = vi.fn(() => hanging.promise);
    const report = vi.fn();
    const late = createLateModule(load, report);
    void late.load();
    await vi.advanceTimersByTimeAsync(PART_LIMIT_MS - 1);
    expect(late.getState()).toEqual({ kind: 'loading' });

    await vi.advanceTimersByTimeAsync(1);
    expect(late.getState()).toEqual({ kind: 'failed' });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toMatchObject({ name: 'TimeoutError' });

    void late.load();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('kommt der Teil nach der Frist doch noch, ist er da und bleibt da', async () => {
    vi.useFakeTimers();
    const slow = pending<string>();
    const second = pending<string>();
    const load = vi
      .fn<() => Promise<string>>()
      .mockReturnValueOnce(slow.promise)
      .mockReturnValueOnce(second.promise);
    const late = createLateModule(load, vi.fn());
    void late.load();
    await vi.advanceTimersByTimeAsync(PART_LIMIT_MS);
    void late.load();
    await vi.advanceTimersByTimeAsync(0);

    slow.resolve('seite');
    await vi.advanceTimersByTimeAsync(0);
    expect(late.getState()).toEqual({ kind: 'ready', module: 'seite' });

    second.reject(new Error('weg'));
    await vi.advanceTimersByTimeAsync(PART_LIMIT_MS);
    expect(late.getState()).toEqual({ kind: 'ready', module: 'seite' });
  });

  it('`inTime` reicht Ergebnis und Fehler durch und lässt keine Frist zurück', async () => {
    vi.useFakeTimers();
    await expect(inTime(Promise.resolve('seite'))).resolves.toBe('seite');
    await expect(inTime(Promise.reject(new Error('weg')))).rejects.toThrow('weg');
    expect(vi.getTimerCount()).toBe(0);
  });
});
