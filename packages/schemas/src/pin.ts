import { z } from 'zod';

// Form eines PIN beim SETZEN (ADR 0025 Punkt 3: 4 Ziffern Standard, bis 6 erlaubt; Touch-bedienbar ohne
// Schulung). Eine Definition fuer alle Setzen-Pfade — `redeemInvitation` (Inhaber-Code), `createStaffUser`
// (Start-PIN) und `setStaffPin`. BEWUSST NICHT am `signIn`-Schema: dort bleibt die reine Laengengrenze,
// damit die Ablehnung eines falsch geformten PIN nicht von „falscher PIN" unterscheidbar ist (kein
// Oracle). Der PIN wird nur als Hash gespeichert und nie geloggt.
export const PIN_PATTERN = /^[0-9]{4,6}$/;
export const PinSchema = z.string().regex(PIN_PATTERN);
export type Pin = z.infer<typeof PinSchema>;
