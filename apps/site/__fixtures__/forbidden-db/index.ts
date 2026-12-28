// VERBOTEN (Gegenprobe für test/module-boundary.test.ts): Die Website importiert @fluvo/db. Datenbank-Zugang gibt es nur
// in apps/api über withTenant (ADR 0078 Punkt 1).
import { withTenant } from '@fluvo/db';

export const forbiddenValue = `site darf das nicht: ${withTenant.name}`;
