import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { describeCommandFailure, OperatorCommandAborted } from '../../ops/operator-account-run.js';
import { processTerminal } from '../../ops/operator-account-terminal.js';

// Das Terminal des Befehls `operator-account` (ADR 0071 Punkt 5 und 7) an einem Ersatz fuer stdin, stdout und die
// Signale des Prozesses: Endet die Eingabe (Ende, Schliessen, Fehler) oder kommt SIGTERM oder SIGHUP, bricht das Lesen
// ab, der Rohmodus geht aus, und der Befehl endet mit einem eigenen Exit-Code, statt zu haengen. Eine Abbruch-Meldung
// nennt Fehlerklasse und SQLSTATE, nie Eingaben.

class FakeInput extends EventEmitter {
  readonly isTTY = true;
  readableEnded = false;
  readonly rawModes: boolean[] = [];
  setRawMode(mode: boolean): this {
    this.rawModes.push(mode);
    return this;
  }
  setEncoding(): this {
    return this;
  }
  resume(): this {
    return this;
  }
  pause(): this {
    return this;
  }
}

function fakeIo() {
  const stdin = new FakeInput();
  const signals = new EventEmitter();
  const written: string[] = [];
  const stdout = { isTTY: true, write: (text: string) => written.push(text) };
  const stderr = { write: (text: string) => written.push(text) };
  return { io: { stdin, stdout, stderr, signals }, stdin, signals, written };
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('operator command terminal', () => {
  it('reads a line typed in raw mode and leaves raw mode afterwards', async () => {
    const { io, stdin } = fakeIo();
    const reading = processTerminal(io).readLine('Code: ');
    stdin.emit('data', '123456\r');
    await expect(reading).resolves.toBe('123456');
    expect(stdin.rawModes).toEqual([true, false]);
  });

  it.each([
    ['the end of the input', (stdin: FakeInput) => stdin.emit('end')],
    ['a closed input', (stdin: FakeInput) => stdin.emit('close')],
    ['an input error', (stdin: FakeInput) => stdin.emit('error', new Error('EIO'))],
  ])('aborts on %s and leaves raw mode', async (_label, happen) => {
    const { io, stdin } = fakeIo();
    const reading = processTerminal(io).readSecret('Passwort: ');
    await nextTurn();
    happen(stdin);
    await expect(reading).rejects.toBeInstanceOf(OperatorCommandAborted);
    expect(stdin.rawModes).toEqual([true, false]);
    expect(stdin.listenerCount('data')).toBe(0);
  });

  it.each(['SIGTERM', 'SIGHUP'])('aborts on %s and leaves raw mode', async (signal) => {
    const { io, stdin, signals } = fakeIo();
    const reading = processTerminal(io).readSecret('Passwort: ');
    await nextTurn();
    signals.emit(signal);
    await expect(reading).rejects.toBeInstanceOf(OperatorCommandAborted);
    expect(stdin.rawModes).toEqual([true, false]);
    expect(signals.listenerCount(signal)).toBe(0);
  });

  it('does not wait for keys when the input has already ended', async () => {
    const { io, stdin } = fakeIo();
    stdin.readableEnded = true;
    await expect(processTerminal(io).readLine('Code: ')).rejects.toBeInstanceOf(
      OperatorCommandAborted,
    );
    expect(stdin.rawModes.at(-1) ?? false).toBe(false);
  });

  it('never echoes a secret', async () => {
    const { io, stdin, written } = fakeIo();
    const reading = processTerminal(io).readSecret('Passwort: ');
    stdin.emit('data', 'erfundenes Passwort\r');
    await reading;
    expect(written.join('')).not.toContain('erfundenes Passwort');
  });
});

describe('describeCommandFailure', () => {
  it('gives an abort its own exit code', () => {
    expect(describeCommandFailure(new OperatorCommandAborted())).toMatchObject({
      exitCode: 130,
    });
  });

  it('names the class and the SQLSTATE of a database error, never its message', () => {
    const error = Object.assign(new Error('Schluessel (login_name)=(betrieb.test) existiert'), {
      code: '23505',
    });
    const failure = describeCommandFailure(error);
    expect(failure.exitCode).toBe(1);
    expect(failure.message).toContain('Error');
    expect(failure.message).toContain('23505');
    expect(failure.message).not.toContain('betrieb.test');
  });

  it('finds the SQLSTATE behind a wrapping query error', () => {
    const cause = Object.assign(new Error('Verbindung zu geheim.example.invalid'), {
      code: '53300',
    });
    const failure = describeCommandFailure(new Error('Failed query', { cause }));
    expect(failure.message).toContain('53300');
    expect(failure.message).not.toContain('geheim.example.invalid');
  });

  it('leaves out a code that does not look like one', () => {
    const error = Object.assign(new Error('x'), { code: 'passwort mit leerzeichen' });
    expect(describeCommandFailure(error).message).not.toContain('passwort');
  });
});
