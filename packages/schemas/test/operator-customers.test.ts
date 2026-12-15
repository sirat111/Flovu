import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  OperatorCustomerResponseSchema,
  OperatorCustomerSchema,
  OperatorCustomersResponseSchema,
} from '../src/index.js';
import * as narrow from '../src/operator-customers.js';

// Kundenliste des Betreiber-Bereichs (ADR 0069, Nachtrag 2026-12-10): je Restaurant Kennung, Anzeigename und
// Anlagedatum aus dem Verzeichnis — mehr nicht. Ein Eintrag, den das Verzeichnis nicht sauber liefert, erscheint als
// eigene Form nur mit seiner Kennung. Erfundene Namen und Kennungen.

const COMPLETE = {
  entry: 'complete',
  tenant_id: '7e57e57e-0000-4000-8000-0000000000c1',
  name: 'Test-Pizzeria Kundenliste (erfunden)',
  created_at: '2026-12-10T09:00:00.000Z',
};
const INCOMPLETE = { entry: 'incomplete', tenant_id: '7e57e57e-0000-4000-8000-0000000000c2' };

describe('OperatorCustomerSchema', () => {
  it('accepts a complete entry with id, name and creation time', () => {
    expect(OperatorCustomerSchema.parse(COMPLETE)).toEqual(COMPLETE);
  });

  it('accepts a complete entry whose name was cleared', () => {
    const cleared = { ...COMPLETE, name: null };
    expect(OperatorCustomerSchema.parse(cleared)).toEqual(cleared);
  });

  it('accepts an incomplete entry that carries only its id', () => {
    expect(OperatorCustomerSchema.parse(INCOMPLETE)).toEqual(INCOMPLETE);
  });

  it.each([
    ['an empty name', { ...COMPLETE, name: '' }],
    [
      'a missing name field',
      { entry: COMPLETE.entry, tenant_id: COMPLETE.tenant_id, created_at: COMPLETE.created_at },
    ],
    ['an id that is no uuid', { ...COMPLETE, tenant_id: 'pizzeria-erfunden' }],
    ['a creation time without a time zone', { ...COMPLETE, created_at: '2026-12-10T09:00:00' }],
    [
      'a creation time with an offset instead of UTC',
      { ...COMPLETE, created_at: '2026-12-10T10:00:00+01:00' },
    ],
    ['an address next to the name', { ...COMPLETE, street: 'Erfundene Straße 1' }],
    ['an unknown kind of entry', { ...COMPLETE, entry: 'draft' }],
    ['an incomplete entry with a name', { ...INCOMPLETE, name: COMPLETE.name }],
    [
      'an incomplete entry with a creation time',
      { ...INCOMPLETE, created_at: COMPLETE.created_at },
    ],
  ])('rejects %s', (_label, value) => {
    expect(OperatorCustomerSchema.safeParse(value).success).toBe(false);
  });
});

describe('answers of the customer ways', () => {
  it('the list carries complete and incomplete entries', () => {
    const list = { customers: [COMPLETE, { ...COMPLETE, name: null }, INCOMPLETE] };
    expect(OperatorCustomersResponseSchema.parse(list)).toEqual(list);
    expect(OperatorCustomersResponseSchema.parse({ customers: [] })).toEqual({ customers: [] });
  });

  it('the single customer carries exactly one entry', () => {
    expect(OperatorCustomerResponseSchema.parse({ customer: COMPLETE })).toEqual({
      customer: COMPLETE,
    });
    expect(OperatorCustomerResponseSchema.parse({ customer: INCOMPLETE })).toEqual({
      customer: INCOMPLETE,
    });
    expect(OperatorCustomerResponseSchema.safeParse({ customers: [COMPLETE] }).success).toBe(false);
  });

  it('reject fields next to the entries', () => {
    expect(OperatorCustomersResponseSchema.safeParse({ customers: [], total: 0 }).success).toBe(
      false,
    );
  });
});

// Die Betreiber-App holt die Formen über den schmalen Unter-Export, nicht über den ganzen Paket-Eingang.
describe('narrow entry for the operator app', () => {
  it('is listed in the package under its own name and points to this file', () => {
    const manifest = z
      .object({ exports: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    expect(manifest.exports['./operator-customers']).toBe('./src/operator-customers.ts');
  });

  it('offers the same schemas as the package entry', () => {
    expect(narrow.OperatorCustomerSchema).toBe(OperatorCustomerSchema);
    expect(narrow.OperatorCustomersResponseSchema).toBe(OperatorCustomersResponseSchema);
    expect(narrow.OperatorCustomerResponseSchema).toBe(OperatorCustomerResponseSchema);
  });
});
