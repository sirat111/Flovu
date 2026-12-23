import { z } from 'zod';

// Was der Betreiber im Betrieb eines Restaurants aendern darf, nach Bereichen (ADR 0075 Punkt 3, Nachtrag 2026-12-19).
// Dieselbe Befugnis steht an der freigeschalteten Route und in der Sitzungsabfrage: Die App oeffnet damit nur, was der
// Server auch annimmt. Entscheiden tut immer der Server an der Route.
export const OPERATOR_PERMISSIONS = [
  'orders',
  'menu',
  'delivery_zones',
  'offers',
  'opening_hours',
  'receipt',
  'tenant_profile',
] as const;
export const OperatorPermissionSchema = z.enum(OPERATOR_PERMISSIONS);
export type OperatorPermission = z.infer<typeof OperatorPermissionSchema>;

// Die Liste in einer Antwort: Eine Befugnis, die diese Fassung nicht kennt, faellt weg, statt die Antwort scheitern zu
// lassen; was fehlt, bleibt in der App gesperrt. Jede steht danach einmal da, in der festen Reihenfolge.
export const OperatorPermissionListSchema = z
  .array(z.string())
  .transform((named): OperatorPermission[] =>
    OPERATOR_PERMISSIONS.filter((permission) => named.includes(permission)),
  );
