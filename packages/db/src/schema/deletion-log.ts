import { sql } from 'drizzle-orm';
import { bigint, check, foreignKey, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Loeschregister (ADR 0066 Abschnitt 7): je geloeschtem Ziel ein Eintrag, im selben Schritt wie die Loeschung. Nur
// interne Kennungen, nie eine Rufnummer oder ihr Hash (eine Rufnummer liesse sich durch Ausprobieren zurueckrechnen).
// Nach einem Rueckspielen loescht ein Betreiber-Befehl die genannten Zeilen erneut. `seq` vergibt die Datenbank ueber
// alle Restaurants: In dieser Reihenfolge schiebt der Sicherungs-Container die Eintraege zum zweiten Ort. Deshalb darf
// die Laufzeitrolle nur INSERT (Migration 0048): Mit Leserecht liessen sich fremde Loeschungen abzaehlen. Aendern oder
// loeschen kann auch die Eigentuemerin nichts (Migration 0076).
export const deletionLog = pgTable(
  'deletion_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    tenantId: uuid('tenant_id').notNull(),
    // Welche Tabelle: `customers` (Kennung des Eintrags), `order_customer_details` oder `order_item_notes` (Kennung
    // der Bestellung), `callback_tickets` (Kennung des Zettels). Dieselbe Liste wie `DeletionTargetKindSchema`.
    targetKind: text('target_kind').notNull(),
    targetId: uuid('target_id').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    check(
      'deletion_log_target_kind_ck',
      sql`target_kind in ('customer', 'order_details', 'order_notes', 'callback_ticket')`,
    ),
  ],
);
