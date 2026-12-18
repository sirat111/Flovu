import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from '../error-report/client-error-report';
import { fakeToneContext } from './live.test-support';
import { SOUND_CHECK_MS, createTonePlayer } from './tone-player';

// Der Tonspieler: weiß vor dem ersten Klingeln, ob der Browser Ton erlaubt, und spielt die Schleife höchstens einmal.

let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  vi.useFakeTimers();
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(() => {
  installClientErrorReporter(null);
  vi.useRealTimers();
});

function setup(initial: 'running' | 'suspended' = 'running') {
  const fake = fakeToneContext(initial);
  const create = vi.fn(() => fake.context);
  const player = createTonePlayer(create);
  const changed = vi.fn<() => void>();
  const unsubscribe = player.subscribe(changed);
  return { fake, player, changed, create, unsubscribe };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('Zustand des Tons', () => {
  it('legt den Ton erst an, wenn jemand ihn braucht', () => {
    const create = vi.fn(() => fakeToneContext().context);
    createTonePlayer(create);
    expect(create).not.toHaveBeenCalled();
  });

  it('ist bereit, wenn der Browser Ton erlaubt', async () => {
    const { player } = setup('running');
    await advance(0);
    expect(player.state()).toBe('ready');
  });

  it('erkennt die Sperre ohne dass etwas klingelt, aber erst nach kurzer Bedenkzeit', async () => {
    const { player, changed } = setup('suspended');
    await advance(SOUND_CHECK_MS - 1);
    expect(player.state()).toBe('checking');
    await advance(1);
    expect(player.state()).toBe('locked');
    expect(changed).toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('gilt nicht als gesperrt, wenn der Browser den Ton gleich nach dem Anlegen freigibt', async () => {
    const { player, fake } = setup('suspended');
    fake.become('running');
    await advance(2 * SOUND_CHECK_MS);
    expect(player.state()).toBe('ready');
  });

  it('prüft nach einer Unterbrechung neu', async () => {
    const { player, fake } = setup('running');
    await advance(0);
    fake.forbid();
    fake.become('interrupted');
    await advance(SOUND_CHECK_MS);
    expect(player.state()).toBe('locked');
    fake.allow();
    player.recheck();
    await advance(0);
    expect(player.state()).toBe('ready');
  });

  it('meldet fehlendes Web Audio einmal', async () => {
    const player = createTonePlayer(() => null);
    player.subscribe(() => undefined)();
    player.subscribe(() => undefined);
    player.unlock();
    await advance(SOUND_CHECK_MS);
    expect(player.state()).toBe('broken');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('client.sound_unavailable', expect.anything());
  });

  it('meldet ein Scheitern beim Anlegen und beim Abspielen mit seinem Fehler', async () => {
    const error = new DOMException('kein Gerät', 'NotSupportedError');
    const broken = createTonePlayer(() => {
      throw error;
    });
    broken.subscribe(() => undefined);
    expect(broken.state()).toBe('broken');
    expect(report).toHaveBeenLastCalledWith('client.sound_unavailable', { error });

    const { player, fake } = setup('running');
    const failure = new DOMException('geschlossen', 'InvalidStateError');
    fake.context.createBufferSource = () => {
      throw failure;
    };
    player.ring();
    await advance(0);
    expect(player.state()).toBe('broken');
    expect(report).toHaveBeenLastCalledWith('client.sound_unavailable', { error: failure });
  });
});

describe('Klingeln', () => {
  it('spielt eine Schleife, bis losgelassen wird', async () => {
    const { player, fake } = setup();
    await advance(0);
    const release = player.ring();
    expect(fake.loops()).toHaveLength(1);
    release();
    expect(fake.loops()).toHaveLength(0);
  });

  it('klingt auch mit zwei Hüllen nur einmal und hört erst mit der letzten auf', async () => {
    const { player, fake } = setup();
    await advance(0);
    const first = player.ring();
    const second = player.ring();
    expect(fake.loops()).toHaveLength(1);
    first();
    first();
    expect(fake.loops()).toHaveLength(1);
    second();
    expect(fake.loops()).toHaveLength(0);
  });

  it('beginnt mit der Freigabe, wenn vorher schon etwas klingelt', async () => {
    const { player, fake } = setup('suspended');
    await advance(SOUND_CHECK_MS);
    player.ring();
    expect(fake.loops()).toHaveLength(0);
    fake.allow();
    player.unlock();
    await advance(0);
    expect(player.state()).toBe('ready');
    expect(fake.loops()).toHaveLength(1);
  });

  it('klingt nach einer Unterbrechung mit einer Schleife weiter', async () => {
    const { player, fake } = setup();
    await advance(0);
    player.ring();
    fake.forbid();
    fake.become('suspended');
    await advance(SOUND_CHECK_MS);
    fake.become('running');
    await advance(0);
    expect(fake.loops()).toHaveLength(1);
  });

  it('stört die Schleife nicht, wenn ein Rückruf dazukommt', async () => {
    const { player, fake } = setup();
    await advance(0);
    player.ring();
    const [loop] = fake.loops();
    player.playCallback();
    expect(fake.loops()).toEqual([loop]);
    expect(fake.shots()).toHaveLength(1);
  });
});

describe('Ton einschalten', () => {
  it('gibt frei und spielt kurz vor', async () => {
    const { player, fake } = setup('suspended');
    await advance(SOUND_CHECK_MS);
    fake.allow();
    player.enable();
    await advance(0);
    expect(player.state()).toBe('ready');
    expect(fake.shots()).toHaveLength(1);
  });

  it('spielt nicht zusätzlich vor, wenn schon eine Bestellung klingelt', async () => {
    const { player, fake } = setup('suspended');
    await advance(SOUND_CHECK_MS);
    player.ring();
    fake.allow();
    player.enable();
    await advance(0);
    expect(fake.loops()).toHaveLength(1);
    expect(fake.shots()).toHaveLength(0);
  });

  it('schaltet bei einer anderen Berührung still frei', async () => {
    const { player, fake } = setup('suspended');
    await advance(SOUND_CHECK_MS);
    fake.allow();
    player.unlock();
    await advance(0);
    expect(player.state()).toBe('ready');
    expect(fake.sources).toHaveLength(0);
  });

  it('holt einen Rückruf-Ton nach der Freigabe nicht nach', async () => {
    const { player, fake } = setup('suspended');
    await advance(SOUND_CHECK_MS);
    player.playCallback();
    fake.allow();
    player.unlock();
    await advance(0);
    expect(fake.sources).toHaveLength(0);
  });
});
