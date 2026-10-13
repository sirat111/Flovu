import { z } from 'zod';

// Anmelde-Sitzung an einem Geraet (AP-026, Plan B1/B3; ADR 0025 Punkt 1/5/7). Die Sitzung ist der
// Auth-Zustand am Geraet (getrennt von der Kassen-/Personenschicht `staff_shifts`). Opakes Token nur
// als Hash (`token_hash`, global unique — der Lese-Pfad ist tenant-agnostisch). Genau EINE aktive
// Sitzung je Geraet (Personenwechsel ersetzt die bestehende, FA-19-T5). `expires_at = created_at + 24 h`
// (oberer Sicherheits-Deckel, ADR 0025 Punkt 5); keine Auto-Abmeldung bei Inaktivitaet.
//
// Beendigungsgrund (nur beim Ende gesetzt): `replaced` (eine andere Person meldete sich am selben
// Geraet an), `signed_out` (ausdrueckliche Abmeldung), `expired` (24-h-Deckel ueberschritten).
export const AuthSessionEndReasonSchema = z.enum(['replaced', 'signed_out', 'expired']);
export type AuthSessionEndReason = z.infer<typeof AuthSessionEndReasonSchema>;

// Zaehler-Subjekt der Fehlversuchs-Sperre (ADR 0025 Punkt 4): je Geraet UND je Nutzer getrennt gezaehlt.
export const AuthAttemptSubjectKindSchema = z.enum(['device', 'user']);
export type AuthAttemptSubjectKind = z.infer<typeof AuthAttemptSubjectKindSchema>;
