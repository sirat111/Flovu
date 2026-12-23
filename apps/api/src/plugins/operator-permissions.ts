import type { FastifyInstance } from 'fastify';
import { OPERATOR_PERMISSIONS, type OperatorPermission } from '@fluvo/schemas';

// Sammelt die Befugnisse, mit denen Routen sich fuer den Betreiber freischalten (`operatorMay`), fuer die
// Sitzungsabfrage der App (ADR 0075, Nachtrag 2026-12-19). Vor den Routen aufrufen: Der Hook sieht nur, was danach
// registriert wird. Vollstaendig ist die Liste erst, wenn die App bereit ist, deshalb eine Funktion.
export function collectOperatorPermissions(
  app: FastifyInstance,
): () => readonly OperatorPermission[] {
  const opened = new Set<OperatorPermission>();
  app.addHook('onRoute', (route) => {
    const permission = route.config?.operatorAccess;
    if (permission !== undefined) opened.add(permission);
  });
  return () => OPERATOR_PERMISSIONS.filter((permission) => opened.has(permission));
}
