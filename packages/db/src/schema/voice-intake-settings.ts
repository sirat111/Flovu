import { boolean, foreignKey, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Schalter der KI-Annahme je Restaurant (FA-13): eine Zeile je Restaurant, nur der Schalter und wann er zuletzt
// geschrieben wurde. Fehlt die Zeile, gilt „aus"; die Rechte und RLS regelt die Migration 0068.
export const voiceIntakeSettings = pgTable(
  'voice_intake_settings',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    enabled: boolean('enabled').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] })],
);
