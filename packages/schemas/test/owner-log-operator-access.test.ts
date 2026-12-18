import { describe, expect, it } from 'vitest';
import {
  OWNER_LOG_AREA,
  OwnerLogAreaSchema,
  OwnerLogChangeSchema,
  OwnerLogEntrySchema,
  OwnerLogEventTypeSchema,
  OwnerLogQuerySchema,
  ownerLogTypesOf,
} from '@fluvo/schemas';

// Der Inhaber sieht im eigenen Protokoll, wann der Betreiber in seinem Betrieb war (ADR 0075 Punkt 4 und Entscheidung
// 6): ein eigener Bereich mit Beginn und Ende, ohne Namen, ohne Konto, ohne weitere Werte. Erfundene IDs.

const ID = 'aaaaaaaa-0000-4000-8000-000000000075';
const OPERATOR = { kind: 'operator', name: null, role: null } as const;

const row = (type: string, extra: Record<string, unknown> = {}) => ({
  id: ID,
  at: '2026-12-09T10:00:00.000Z',
  area: 'operator_access',
  actor: OPERATOR,
  warning_confirmed: false,
  change: { type, ...extra },
});

describe('the area of the operator access', () => {
  it('is an area of the owner log and can be chosen in the query', () => {
    expect(OwnerLogAreaSchema.safeParse('operator_access').success).toBe(true);
    expect(OwnerLogQuerySchema.parse({ area: 'operator_access' })).toEqual({
      area: 'operator_access',
    });
  });

  it('holds exactly the start and the end of an access', () => {
    expect([...ownerLogTypesOf('operator_access')].sort()).toEqual([
      'operator.entered',
      'operator.left',
    ]);
    expect(OWNER_LOG_AREA['operator.entered']).toBe('operator_access');
    expect(OWNER_LOG_AREA['operator.left']).toBe('operator_access');
  });

  it('both kinds are owner log kinds and part of the view of everything', () => {
    for (const type of ['operator.entered', 'operator.left']) {
      expect(OwnerLogEventTypeSchema.safeParse(type).success, type).toBe(true);
      expect(ownerLogTypesOf(), type).toContain(type);
    }
  });

  it('no other area holds them', () => {
    for (const area of OwnerLogAreaSchema.options.filter((a) => a !== 'operator_access')) {
      expect(ownerLogTypesOf(area), area).not.toContain('operator.entered');
      expect(ownerLogTypesOf(area), area).not.toContain('operator.left');
    }
  });
});

describe('a row of the operator access', () => {
  it.each(['operator.entered', 'operator.left'])('%s carries only its type', (type) => {
    expect(OwnerLogChangeSchema.parse({ type })).toEqual({ type });
    expect(OwnerLogEntrySchema.safeParse(row(type)).success).toBe(true);
  });

  it('carries no account, no name, no restaurant and no order', () => {
    for (const extra of [
      { account_id: 'cccccccc-0000-4000-8000-000000000075' },
      { name: 'Betreiber (erfunden)' },
      { tenant_id: 'dddddddd-0000-4000-8000-000000000004' },
      { order: { id: 'bbbbbbbb-0000-4000-8000-000000000002', number: '0412' } },
    ]) {
      expect(OwnerLogEntrySchema.safeParse(row('operator.entered', extra)).success).toBe(false);
    }
  });

  it('stands only in its own area', () => {
    for (const area of ['orders', 'menu', 'hours_zones', 'ki_stop', 'people']) {
      expect(OwnerLogEntrySchema.safeParse({ ...row('operator.left'), area }).success, area).toBe(
        false,
      );
    }
  });
});
