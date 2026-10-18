import { sql } from 'drizzle-orm';
import { check, foreignKey, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { orderItems } from './order-items.js';
import { tenants } from './tenants.js';

// Positionsnotiz (AP-032, Sonderwunsch wie „ohne Zwiebeln"). Klasse a (ADR 0016): getrennt von den
// append-only Positionen, damit sie als ganze Zeile geloescht werden kann, waehrend der Beleg bleibt.
// Je Fassung und Position hoechstens eine Notiz; eine Aenderung schreibt die Notizen der neuen Fassung
// neu, statt alte zu ueberschreiben. Nie in Ereignissen, Logs, Fehlermeldungen oder URLs — das
// Ereignis traegt nur die Anzahl `positions_with_note`.
export const orderItemNotes = pgTable(
  'order_item_notes',
  {
    tenantId: uuid('tenant_id').notNull(),
    orderId: uuid('order_id').notNull(),
    revision: integer('revision').notNull(),
    positionNo: integer('position_no').notNull(),
    note: text('note').notNull(),
  },
  (t) => [
    primaryKey({
      name: 'order_item_notes_pk',
      columns: [t.tenantId, t.orderId, t.revision, t.positionNo],
    }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Auf die Positions-Eindeutigkeit von order_items: keine Notiz ohne Position derselben Fassung,
    // und ueber tenant_id zugleich die Mandanten-Wand.
    foreignKey({
      name: 'order_item_notes_position_fk',
      columns: [t.tenantId, t.orderId, t.revision, t.positionNo],
      foreignColumns: [
        orderItems.tenantId,
        orderItems.orderId,
        orderItems.revision,
        orderItems.positionNo,
      ],
    }),
    // Tiefenverteidigung hinter dem Zod-Schema (MAX_POSITION_NOTE_LENGTH).
    check('order_item_notes_note_length_ck', sql`char_length(note) between 1 and 140`),
    check('order_item_notes_revision_ck', sql`revision > 0`),
    check('order_item_notes_position_no_ck', sql`position_no > 0`),
  ],
);
