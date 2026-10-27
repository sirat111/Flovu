import { describe, expect, it } from 'vitest';
// Reine Regel `expectsContactName(orderType, requireNameTakeaway)` (K5/FA-05): sagt, ob fuer die
// Bestellart ein Name erwartet wird. Seit Q62 ist das ein Hinweis fuer die Oberflaeche (Vorschau), keine
// Sperre beim Anlegen. Bei Lieferung und Abholung immer; bei Mitnehmen nur, wenn die
// Restaurant-Einstellung `require_name_takeaway` aktiv ist (Standard aus).
import { expectsContactName } from '@fluvo/core';

describe('expectsContactName', () => {
  it('requires a name for pickup regardless of the setting', () => {
    expect(expectsContactName('pickup', false)).toBe(true);
    expect(expectsContactName('pickup', true)).toBe(true);
  });

  it('requires a name for takeaway only when the setting is on', () => {
    expect(expectsContactName('takeaway', false)).toBe(false);
    expect(expectsContactName('takeaway', true)).toBe(true);
  });

  it('requires a name for delivery regardless of the setting', () => {
    expect(expectsContactName('delivery', false)).toBe(true);
    expect(expectsContactName('delivery', true)).toBe(true);
  });
});
