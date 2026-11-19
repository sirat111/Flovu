import type { z } from 'zod';
import { isBelowListPrice } from './offer.js';

// Gemeinsame Regeln fuer die Formen einer Kombi-Gruppe (ADR 0065, Nachtrag 2026-11-19): die gewaehlte Gruppe der
// Vorschau und die eingefrorene Gruppe der Lesewege pruefen ihre Summen gleich. Paketintern, nicht ueber index.ts
// exportiert.

// Nicht fallend: jeder Wert ist mindestens so gross wie sein Vorgaenger, gleiche Werte nebeneinander sind erlaubt. Wer
// zusaetzlich keine Doppelten will, prueft das getrennt (`hasNoRepeats`).
export function isAscending(values: readonly number[]): boolean {
  return values.every((value, index) => {
    const previous = values[index - 1];
    return previous === undefined || previous <= value;
  });
}

export function hasNoRepeats(values: readonly number[]): boolean {
  return new Set(values).size === values.length;
}

interface ComboGroupSums {
  readonly combo_price_cents: number;
  readonly list_price_sum_cents: number;
}

interface ComboGroupPart {
  readonly share_cents: number;
  readonly list_price_cents: number;
}

// Die Anteile ergeben genau den Kombipreis, die Kartenpreise genau die eingefrorene Summe, kein Anteil liegt ueber
// seinem Kartenpreis, und der Kombipreis liegt unter der Summe (wie `order_combo_groups_combo_below_list_ck`). `partsPath`
// ist das Feld der Teile in der jeweiligen Form.
export function refineComboGroupSums(
  group: ComboGroupSums,
  parts: readonly ComboGroupPart[],
  partsPath: string,
  ctx: z.core.$RefinementCtx,
): void {
  const issue = (message: string): void => {
    ctx.addIssue({ code: 'custom', path: [partsPath], message });
  };
  const sum = (values: readonly number[]): number =>
    values.reduce((total, value) => total + value, 0);
  if (sum(parts.map((part) => part.share_cents)) !== group.combo_price_cents) {
    issue('shares do not add up to the combo price');
  }
  if (sum(parts.map((part) => part.list_price_cents)) !== group.list_price_sum_cents) {
    issue('menu prices do not add up to the stored sum');
  }
  if (parts.some((part) => part.share_cents > part.list_price_cents)) {
    issue('share above the menu price');
  }
  if (!isBelowListPrice(group.combo_price_cents, group.list_price_sum_cents)) {
    ctx.addIssue({
      code: 'custom',
      path: ['combo_price_cents'],
      message: 'combo price not below the sum of menu prices',
    });
  }
}
