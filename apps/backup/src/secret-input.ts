// Geheimnisse für einen einzelnen Lauf im Ernstfall (Öffnungsschlüssel, Lese-Zugang zum zweiten Ort)
// kommen nur über stdin: nie als Argument, nie in der Umgebung, nie auf der Platte. Gelesen wird nur in
// den Arbeitsspeicher und nur bis zu einer kleinen Obergrenze.
import type { Readable } from 'node:stream';

export type SecretInput =
  { ok: true; data: Buffer } | { ok: false; reason: 'too_large' | 'unreadable' | 'aborted' };

// Byte-Order-Mark am Anfang, wie sie Werkzeuge unter Windows gern voranstellen.
const LEADING_BOM = new RegExp(`^${String.fromCodePoint(0xfeff)}`);

/**
 * Liest stdin bis zum Ende, aber höchstens `maxBytes`; ein Abbruch beendet auch ein Warten auf eine
 * Eingabe, die nie kommt.
 */
export function readSecretInput(
  stream: Readable,
  maxBytes: number,
  signal: AbortSignal | undefined,
): Promise<SecretInput> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = (result: SecretInput): void => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
      stream.pause();
      resolve(result);
    };
    function onData(chunk: Buffer | string): void {
      const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += data.length;
      if (size > maxBytes) finish({ ok: false, reason: 'too_large' });
      else chunks.push(data);
    }
    function onEnd(): void {
      finish({ ok: true, data: Buffer.concat(chunks) });
    }
    function onError(): void {
      // Eigens benannt: Ein Lesefehler deutet auf die Leitung, nicht auf eine fehlende Eingabe.
      finish({ ok: false, reason: 'unreadable' });
    }
    function onAbort(): void {
      finish({ ok: false, reason: 'aborted' });
    }
    if (signal?.aborted === true) {
      resolve({ ok: false, reason: 'aborted' });
      return;
    }
    stream.on('data', onData);
    stream.once('end', onEnd);
    stream.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Nicht leere Zeilen ohne BOM, Windows-Zeilenenden und Leerraum an den Rändern. */
export function secretLines(data: Buffer): string[] {
  return data
    .toString('utf8')
    .replace(LEADING_BOM, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}
