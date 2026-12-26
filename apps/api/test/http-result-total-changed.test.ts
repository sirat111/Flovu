import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { CreateOrderResultSchema, type CreateOrderResult } from '@fluvo/schemas';
import { checkOutcome, sendOutcome } from '../src/http-result.js';

// `total_changed` (ADR 0070 Punkt 1) ist eine erwartbare Ablehnung mit eigenem Inhalt, der neuen Summe. Nur eine Antwort
// mit 409 trägt sie hinaus; bei jedem anderen Status bliebe allein der Code übrig, und der Aufrufer könnte die neue
// Summe nicht vorlesen.

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function answerTo(result: CreateOrderResult) {
  app = Fastify({ logger: false });
  app.get('/', (_request, reply) =>
    sendOutcome(reply, checkOutcome(result, CreateOrderResultSchema), 201),
  );
  return app.inject({ method: 'GET', url: '/' });
}

describe('sendOutcome — total_changed', () => {
  it('answers 409 and carries the new total', async () => {
    const response = await answerTo({ ok: false, error: 'total_changed', total_cents: 2350 });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ ok: false, error: 'total_changed', total_cents: 2350 });
  });
});
