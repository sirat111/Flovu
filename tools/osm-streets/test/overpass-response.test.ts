import { describe, expect, it } from 'vitest';
// Nachbesserung B1 (AP-034, Pruefrunde 1): Overpass meldet einen Server-Timeout NICHT per HTTP-Status,
// sondern mit HTTP 200, leeren `elements` und einem `remark` („runtime error: …"). Das darf nicht als
// „PLZ hat 0 Strassen" durchgehen, sondern muss wie ein 5xx wiederholt werden.
import { evaluateOverpassResponse } from '../src/overpass-response.js';

describe('evaluateOverpassResponse', () => {
  it('treats a runtime-error remark with empty elements as retryable, not as an empty result', () => {
    const verdict = evaluateOverpassResponse({
      elements: [],
      remark: 'runtime error: Query timed out in "query" at line 3 after 181 seconds.',
    });
    expect(verdict.kind).toBe('retry');
  });

  it('treats an out-of-memory remark as retryable', () => {
    const verdict = evaluateOverpassResponse({
      elements: [],
      remark: 'runtime error: Query run out of memory using about 2048 MB of RAM.',
    });
    expect(verdict.kind).toBe('retry');
  });

  // Nachbesserung Pruefrunde 2: JEDES nicht-leere remark gilt als Abbruch — eine vollstaendige
  // Overpass-Antwort traegt normalerweise keines, und mitgelieferte elements koennen abgeschnitten sein.
  it('treats any other non-empty remark as retryable, even with elements already delivered', () => {
    const verdict = evaluateOverpassResponse({
      elements: [{ type: 'way', tags: { name: 'Hauptstraße', highway: 'residential' } }],
      remark: 'runtime remark: something unexpected happened (erfunden)',
    });
    expect(verdict.kind).toBe('retry');
  });

  it('treats a remark without elements as retryable, not as an invalid answer', () => {
    const verdict = evaluateOverpassResponse({ remark: 'runtime error: (erfunden)' });
    expect(verdict.kind).toBe('retry');
  });

  it('accepts a normal answer and hands over its elements', () => {
    const verdict = evaluateOverpassResponse({
      elements: [{ type: 'way', tags: { name: 'Hauptstraße', highway: 'residential' } }],
    });
    expect(verdict).toEqual({
      kind: 'ok',
      elements: [{ type: 'way', tags: { name: 'Hauptstraße', highway: 'residential' } }],
    });
  });

  it('rejects a body that is not an Overpass answer as invalid (not retried, not accepted)', () => {
    expect(evaluateOverpassResponse({ foo: 1 }).kind).toBe('invalid');
    expect(evaluateOverpassResponse('<html>busy</html>').kind).toBe('invalid');
  });
});
