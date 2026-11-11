import { describe, expect, it } from 'vitest';
import {
  CopyMenuChoiceGroupsBodySchema,
  CreateMenuChoiceGroupBodySchema,
  MenuChoiceNameSchema,
  UpdateMenuChoiceBodySchema,
} from '@fluvo/schemas';

// Grenze der Pflicht-Auswahl (ADR 0055): Namen werden vereinheitlicht wie bei Kategorien, damit der Unique-Index ohne
// Gross/klein sie sicher vergleicht; Steuerzeichen und leere Aenderungen gehen nicht durch. Erfundene Testdaten.

describe('MenuChoiceNameSchema', () => {
  it('trims the edges, folds inner whitespace and composes umlauts (NFC)', () => {
    expect(MenuChoiceNameSchema.parse('  Rigatoni   al  forno ')).toBe('Rigatoni al forno');
    const decomposed = 'Spa' + String.fromCodePoint(0x308) + 'tzle';
    expect(MenuChoiceNameSchema.parse(decomposed)).toBe('Spätzle');
    expect(MenuChoiceNameSchema.parse(decomposed)).toHaveLength('Spätzle'.length);
  });

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['a line break', 'Penne\nrigate'],
    ['a zero width space', 'Pen​ne'],
    ['a null byte', 'Penne\u0000'],
    ['more than 100 characters', 'x'.repeat(101)],
  ])('refuses %s', (_label, name) => {
    expect(MenuChoiceNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('route bodies', () => {
  it('refuses a change of an option without name and surcharge', () => {
    expect(UpdateMenuChoiceBodySchema.safeParse({}).success).toBe(false);
    expect(UpdateMenuChoiceBodySchema.safeParse({ surcharge_cents: 0 }).success).toBe(true);
  });

  it('refuses two options of one group that differ only in spelling', () => {
    const body = {
      name: 'Nudelsorte',
      choices: [
        { name: 'Penne', surcharge_cents: 0 },
        { name: ' PENNE ', surcharge_cents: 0 },
      ],
      idempotency_key: 'group-1',
    };
    expect(CreateMenuChoiceGroupBodySchema.safeParse(body).success).toBe(false);
  });

  it('requires the idempotency key to copy', () => {
    const from = '77777777-7777-4777-8777-777777777777';
    expect(CopyMenuChoiceGroupsBodySchema.safeParse({ from_item_id: from }).success).toBe(false);
    expect(
      CopyMenuChoiceGroupsBodySchema.safeParse({ from_item_id: from, idempotency_key: 'copy-1' })
        .success,
    ).toBe(true);
  });
});
