import { describe, expect, it } from 'vitest';
import {
  InvitationDeliverySchema,
  SendInvitationInputSchema,
  SendInvitationOutcomeSchema,
  type MailProvider,
  type SendInvitationInput,
} from '@fluvo/schemas';

// AP-027, Plan B2: der Anbieter-Port `MailProvider` (ADR 0026 Teilentscheidung 2, Regel 10). Im Piloten
// wird der Link MANUELL verschickt; der Port erlaubt den spaeteren Adaptertausch. Minimal: die Eingabe-
// Datenform ist dicht (nur IDs + Link, `.strict()`), und ein Null-Adapter (verschickt nichts) wirft
// nicht.
//
// Hinweis: Dieser Test ist eine reine Datenform-/Port-Pruefung und wird gruen, sobald der Schema-Export
// existiert — die ROTEN Verhaltenstests dieser Scheibe liegen in den `*.db.test.ts` (Tabellen/Befehle).

const VALID: SendInvitationInput = {
  to_user_id: '11111111-1111-4111-8111-111111111111',
  tenant_id: '22222222-2222-4222-8222-222222222222',
  link: 'https://app.example.invalid/einladung#tokenplaceholder',
};

describe('SendInvitationInputSchema', () => {
  it('accepts a valid shape (only IDs and a link)', () => {
    expect(SendInvitationInputSchema.safeParse(VALID).success).toBe(true);
  });

  it('rejects an unknown field (strict — no email, no name sneaks in)', () => {
    expect(
      SendInvitationInputSchema.safeParse({ ...VALID, email: 'x@example.invalid' }).success,
    ).toBe(false);
  });

  it('rejects a missing link', () => {
    const { link: _omit, ...withoutLink } = VALID;
    void _omit;
    expect(SendInvitationInputSchema.safeParse(withoutLink).success).toBe(false);
  });
});

describe('MailProvider null adapter', () => {
  it('resolves with "manual" without throwing (pilot: manual send, nothing is dispatched)', async () => {
    const nullMail: MailProvider = {
      async sendInvitation() {
        // Der Pilot verschickt nicht — der Null-Adapter meldet den manuellen Weg.
        return 'manual';
      },
    };
    await expect(nullMail.sendInvitation(VALID)).resolves.toBe('manual');
  });
});

describe('InvitationDeliverySchema', () => {
  it('is the adapter outcome plus "failed" (route-level, when the adapter throws)', () => {
    expect(SendInvitationOutcomeSchema.options).toEqual(['manual', 'sent']);
    expect(InvitationDeliverySchema.options).toEqual(['manual', 'sent', 'failed']);
  });
});
