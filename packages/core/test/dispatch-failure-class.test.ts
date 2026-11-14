import { classifyHandlerError } from '@fluvo/core';
import {
  DispatchedEventSchema,
  DispatchFailureClassSchema,
  isSchemaViolation,
  SqlStateSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Fehlerklasse eines gescheiterten Handlers (ADR 0056 Punkt 8): Der Verteiler meldet nur eine Klasse aus
// fester Menge und, bei einem Datenbankfehler, dessen SQLSTATE. Meldung, Name und jeder andere `code`
// eines Fehlers koennen Personendaten tragen und werden nie uebernommen (Regel 8). Erfundene Werte.

function zodFailure(): unknown {
  const parsed = DispatchedEventSchema.safeParse({ id: 'keine-uuid', type: 'unbekannt' });
  if (parsed.success) throw new Error('zodFailure: the sample input was unexpectedly valid');
  return parsed.error;
}

const FAKE_FRAGMENTS = ['Erika', 'Mustermann', '23125', 'Musterweg', 'ECONNREFUSED'];

describe('classifyHandlerError', () => {
  it('a database error with a valid SQLSTATE is class database and keeps the code', () => {
    const error = Object.assign(new Error('duplicate key for Erika Mustermann'), { code: '23505' });
    expect(classifyHandlerError(error)).toEqual({ errorClass: 'database', sqlstate: '23505' });
  });

  it('accepts SQLSTATEs with letters, as Postgres writes them', () => {
    const error = Object.assign(new Error('relation missing'), { code: '42P01' });
    expect(classifyHandlerError(error)).toEqual({ errorClass: 'database', sqlstate: '42P01' });
  });

  it('takes the SQLSTATE classes Postgres uses, including P0, XX and lock errors', () => {
    for (const code of ['23505', '42P01', '55P03', 'P0001', 'XX000']) {
      const error = Object.assign(new Error('Key (name)=(Erika Mustermann) exists'), { code });
      expect(classifyHandlerError(error)).toEqual({ errorClass: 'database', sqlstate: code });
    }
  });

  it('a thrown object whose code or cause getter throws is class other, and nothing is thrown', () => {
    const throwingCode = Object.defineProperty(new Error('x'), 'code', {
      get(): never {
        throw new Error('getter for Erika Mustermann');
      },
    });
    const throwingCause = Object.defineProperty({ code: 'EPIPE' }, 'cause', {
      get(): never {
        throw new Error('getter for Erika Mustermann');
      },
    });
    const throwingProxy = new Proxy(
      {},
      {
        get(): never {
          throw new Error('trap for Erika Mustermann');
        },
      },
    );
    for (const sample of [throwingCode, throwingCause, throwingProxy]) {
      expect(classifyHandlerError(sample)).toEqual({ errorClass: 'other' });
    }
  });

  it('a five-letter Node code or an invented word is no SQLSTATE: class other, without a code', () => {
    for (const code of ['EPIPE', 'EPERM', 'MEIER']) {
      const result = classifyHandlerError({ code });
      expect(result).toEqual({ errorClass: 'other' });
      expect(JSON.stringify(result)).not.toContain(code);
    }
  });

  it('decides exactly as the shared SQLSTATE schema does', () => {
    for (const code of ['23505', '42P01', '55P03', 'P0001', 'XX000', 'EPIPE', 'EPERM', 'MEIER']) {
      const isDatabase = classifyHandlerError({ code }).errorClass === 'database';
      expect(isDatabase).toBe(SqlStateSchema.safeParse(code).success);
    }
  });

  it('a failed schema check is class validation', () => {
    expect(classifyHandlerError(zodFailure())).toEqual({ errorClass: 'validation' });
  });

  it('anything else is class other, without a code', () => {
    class ErikaMustermannError extends Error {
      override name = 'ErikaMustermannError';
    }
    const samples: unknown[] = [
      new Error('Bon fuer Erika Mustermann, +49 30 23125 999, Musterweg 1'),
      new ErikaMustermannError('printer_offline'),
      'Erika Mustermann +49 30 23125 999',
      { code: 'Erika_Mustermann' },
      Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' }),
      { code: 'ECONNREFUSED' },
      // Fast ein SQLSTATE, aber klein geschrieben, zu lang oder kein Text.
      { code: '23505x' },
      { code: 'abcde' },
      { code: 23505 },
      null,
      undefined,
    ];
    for (const sample of samples) {
      const result = classifyHandlerError(sample);
      expect(result).toEqual({ errorClass: 'other' });
      expect(Object.keys(result)).toEqual(['errorClass']);
      const text = JSON.stringify(result);
      for (const fragment of FAKE_FRAGMENTS) expect(text).not.toContain(fragment);
    }
  });

  it('every class it returns belongs to the fixed set', () => {
    const samples: unknown[] = [
      Object.assign(new Error('x'), { code: '40001' }),
      zodFailure(),
      new Error('x'),
    ];
    for (const sample of samples) {
      expect(
        DispatchFailureClassSchema.safeParse(classifyHandlerError(sample).errorClass).success,
      ).toBe(true);
    }
    expect(DispatchFailureClassSchema.options).toEqual(['database', 'validation', 'other']);
  });
});

describe('isSchemaViolation', () => {
  it('recognises a ZodError and nothing else', () => {
    expect(isSchemaViolation(zodFailure())).toBe(true);
    expect(isSchemaViolation(new Error('validation failed'))).toBe(false);
    expect(isSchemaViolation({ name: 'ZodError', issues: [] })).toBe(false);
    expect(isSchemaViolation('ZodError')).toBe(false);
    expect(isSchemaViolation(null)).toBe(false);
  });
});
