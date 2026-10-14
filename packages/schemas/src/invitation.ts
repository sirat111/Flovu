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
