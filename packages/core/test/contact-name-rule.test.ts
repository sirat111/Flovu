import { describe, expect, it } from 'vitest';
// Reine Regel `requireContactName(orderType, requireNameTakeaway)` (AP-019, Plan B3, K5/FA-05
// Runde 57): Bei Abholung ist der Name Pflicht; bei Mitnehmen nur, wenn die Restaurant-Einstellung
// `require_name_takeaway` aktiv ist (Standard aus). Bei Lieferung ist der Name ohnehin Pflicht
// (Datenwoerterbuch `order_customer_details.contact_name`). Rot aus dem richtigen Grund, solange der
// Export fehlt (Phase 3).
import { requireContactName } from '@fluvo/core';

describe('requireContactName', () => {
  it('requires a name for pickup regardless of the setting', () => {
    expect(requireContactName('pickup', false)).toBe(true);
    expect(requireContactName('pickup', true)).toBe(true);
  });

  it('requires a name for takeaway only when the setting is on', () => {
    expect(requireContactName('takeaway', false)).toBe(false);
    expect(requireContactName('takeaway', true)).toBe(true);
  });

  it('requires a name for delivery regardless of the setting', () => {
    expect(requireContactName('delivery', false)).toBe(true);
    expect(requireContactName('delivery', true)).toBe(true);
  });
});
