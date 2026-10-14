import { z } from 'zod';

// Einladung (AP-027, Plan B1; ADR 0026 Teilentscheidung 3). Eine `invitations`-Zeile ist eine
// EINMALIGE, ablaufende Einladung, mit der der Inhaber seinen Zugang einrichtet (Handy als Gerät
// `owner_phone` registrieren + Code setzen) oder zuruecksetzt. Datenklasse a (Bezug ueber `user_id`).
// Der Einladungs-Token liegt NUR als SHA-256-Hash (`token_hash`, global eindeutig fuer den
// tenant-agnostischen Lookup); der Klartext wird genau einmal zurueckgegeben und nie gespeichert/geloggt.

// Zweck der Einladung: Erst-Einrichtung oder Zuruecksetzen (Geraeteverlust). String-Literal-Union aus
// dem Schema, kein DB-enum (Muster `order_status`/`users.role`).
export const InvitationPurposeSchema = z.enum(['owner_setup', 'owner_reset']);
export type InvitationPurpose = z.infer<typeof InvitationPurposeSchema>;

// Datenform einer `invitations`-Zeile (K5-Ausschnitt AP-027). `used_at` ist append-artig: von null auf
// einen Zeitstempel, nie zurueck (einmaliges Einlösen). `created_by` ist der Audit-Akteur als reine ID
// (`operator` oder `user:<uuid>`) oder null (Erst-Einladung vor jeder Inhaber-Sitzung). KEIN Klartext-
// Token in dieser Datenform.
export const InvitationSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    purpose: InvitationPurposeSchema,
    user_id: z.uuid(),
    token_hash: z.string().min(1),
    expires_at: z.iso.datetime(),
    used_at: z.iso.datetime().nullable(),
    created_by: z.string().min(1).nullable(),
    created_at: z.iso.datetime(),
  })
  .strict();
export type Invitation = z.infer<typeof InvitationSchema>;
