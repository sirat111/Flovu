import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isDatabaseError } from '../src/index.js';

// Ein Datenbankfehler ist ein Fehler aus einer Abfrage: drizzle wickelt jeden davon in `DrizzleQueryError`, auch
// einen Verbindungsabbruch ohne SQLSTATE. Alles andere — eine verletzte Invariante, die der Code beim Lesen
// feststellt, ein Programmierfehler mit eigenem Code — ist keiner.

describe('isDatabaseError', () => {
  it('recognises a query error wrapped by drizzle, with or without SQLSTATE', () => {
    const pg = Object.assign(new Error('relation does not exist'), { code: '42P01' });
    expect(isDatabaseError(new DrizzleQueryError('select 1', [], pg))).toBe(true);
    expect(
      isDatabaseError(new DrizzleQueryError('select 1', [], new Error('Connection terminated'))),
    ).toBe(true);
  });

  it.each([
    ['a plain error', new Error('readOrderDetail: Invariante verletzt')],
    ['a Node error code', Object.assign(new TypeError('x'), { code: 'ERR_INVALID_ARG_TYPE' })],
    [
      'an unwrapped error that only looks like a SQLSTATE',
      Object.assign(new Error('x'), { code: '40P01' }),
    ],
    ['an error with a lower-case code', Object.assign(new Error('x'), { code: 'invalid_type' })],
    ['a string', 'kaputt'],
    ['undefined', undefined],
  ])('does not treat %s as a database error', (_label, error) => {
    expect(isDatabaseError(error)).toBe(false);
  });
});
