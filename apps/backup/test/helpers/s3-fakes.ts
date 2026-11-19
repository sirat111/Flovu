// Ersatz für den S3-Client: Die Tests zeichnen die Befehle an den Client auf und antworten selbst. Die
// S3-Bibliothek bleibt im Adapter (Importregel `s3-only-in-storage-adapter`), deshalb sehen die Tests
// Klassenname und Eingabe des Befehls statt der Klasse.
import type { S3Sender } from '../../src/storage/s3.ts';

export type Sent = {
  name: string;
  input: Readonly<Record<string, unknown>>;
  abortSignal: AbortSignal | undefined;
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function describeCommand(command: object, options: unknown): Sent {
  const input: unknown = 'input' in command ? command.input : undefined;
  if (!isRecord(input)) throw new Error('command without input');
  const signal = isRecord(options) ? options['abortSignal'] : undefined;
  return {
    name: command.constructor.name,
    input,
    abortSignal: signal instanceof AbortSignal ? signal : undefined,
  };
}

export type FakeClient = { sent: Sent[]; client: S3Sender; destroyed: () => number };

export function fakeClient(answer: (sent: Sent) => unknown): FakeClient {
  const sent: Sent[] = [];
  let destroyed = 0;
  const client: S3Sender = {
    send: async (command, options) => {
      const described = describeCommand(command, options);
      sent.push(described);
      return answer(described);
    },
    destroy: () => {
      destroyed += 1;
    },
  };
  return { sent, client, destroyed: () => destroyed };
}

export function failingClient(error: unknown): FakeClient {
  return fakeClient(() => {
    throw error;
  });
}

/** Fehlerform der S3-Bibliothek: Name und HTTP-Status unter `$metadata`. */
export function s3Error(name: string, httpStatusCode: number, message = 'example service error') {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });
}

export function networkError(message = 'connect ECONNREFUSED 192.0.2.10:443'): Error {
  return Object.assign(new Error(message), { name: 'Error', code: 'ECONNREFUSED' });
}
