import { describe, expect, it } from 'vitest';
// Nachbesserung Phase 5 (AP-034, security-reviewer SOLLTE): Die Overpass-Antwort wurde ungebremst
// komplett in den Speicher gelesen. Ein fehlerhafter oder fremder Server koennte so beliebig viele
// Daten schicken. Die Antwort wird jetzt hoechstens bis zu einer festen Groesse gelesen.
import { readJsonWithLimit } from '../src/read-limited-json.js';

const encoder = new TextEncoder();

// Antwort ohne Content-Length, die in Stuecken eintrifft — so wie ein Server, der streamt.
function chunkedResponse(chunks: readonly string[]): {
  response: Response;
  wasCancelled: () => boolean;
} {
  let cancelled = false;
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk === undefined) controller.close();
      else controller.enqueue(encoder.encode(chunk));
    },
    cancel() {
      cancelled = true;
    },
  });
  return { response: new Response(stream), wasCancelled: () => cancelled };
}

describe('readJsonWithLimit', () => {
  it('parses a body below the limit', async () => {
    const result = await readJsonWithLimit(new Response('{"elements":[]}'), 1_000);
    expect(result).toEqual({ kind: 'ok', body: { elements: [] } });
  });

  it('parses a streamed body that is exactly at the limit', async () => {
    const { response } = chunkedResponse(['{"elements"', ':[]}']);
    const result = await readJsonWithLimit(response, '{"elements":[]}'.length);
    expect(result).toEqual({ kind: 'ok', body: { elements: [] } });
  });

  it('refuses a body whose announced Content-Length is above the limit, without reading it', async () => {
    const response = new Response('{"elements":[]}', {
      headers: { 'content-length': '5000000000' },
    });
    const result = await readJsonWithLimit(response, 1_000);
    expect(result).toEqual({ kind: 'too-large' });
  });

  it('stops reading a streamed body as soon as it grows past the limit and cancels the stream', async () => {
    const chunk = 'x'.repeat(400);
    const { response, wasCancelled } = chunkedResponse([chunk, chunk, chunk, chunk, chunk]);
    const result = await readJsonWithLimit(response, 1_000);
    expect(result).toEqual({ kind: 'too-large' });
    expect(wasCancelled()).toBe(true);
  });

  it('keeps treating broken JSON as a SyntaxError (retryable in the CLI)', async () => {
    await expect(readJsonWithLimit(new Response('{"elements":'), 1_000)).rejects.toBeInstanceOf(
      SyntaxError,
    );
  });

  it('decodes multi-byte characters split across chunks correctly', async () => {
    const bytes = encoder.encode('{"name":"Hauptstraße"}');
    const splitAt = bytes.indexOf(0xc3) + 1; // mitten im „ß"
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent === 0) controller.enqueue(bytes.slice(0, splitAt));
        else if (sent === 1) controller.enqueue(bytes.slice(splitAt));
        else controller.close();
        sent++;
      },
    });
    const result = await readJsonWithLimit(new Response(stream), 1_000);
    expect(result).toEqual({ kind: 'ok', body: { name: 'Hauptstraße' } });
  });
});
