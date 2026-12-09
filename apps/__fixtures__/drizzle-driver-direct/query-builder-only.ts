// GEGENPROBE-FIXTURE: Der Abfrage-Baukasten von drizzle (`drizzle-orm` ohne Treiber-Eingang) öffnet keine
// Verbindung; die Regel `no-direct-pg` darf ihn nicht melden.
import { sql } from 'drizzle-orm';

export const probe = sql`select 1`;
