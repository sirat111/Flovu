import { z } from 'zod';

// Einmal-Ticket der Übergabe vom Betreiber- zum Restaurant-Namen (ADR 0075 Punkt 1): 32 Zufallsbytes als base64url.
// Dieselbe Form stellt der Betreiber-Name aus und nimmt der Einlöse-Weg an. Importiert nur Zod, weil auch der schmale
// Eingang der Betreiber-App sie braucht.
export const StaffAccessTicketSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
