import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { tenants } from './tenants.js';

// Rueckruf-Zettel (ADR 0074): je Gespraech hoechstens einer, offen bis ein Mensch ihn erledigt. Traegt Rufnummer, Name
// und Adresse (Klasse a, ADR 0016), nie einen Freitext, einen Betrag oder eine Notiz; geloescht wird er als ganze Zeile
// nur ueber den Loeschweg (ADR 0066). Nie in Ereignissen, Logs, Fehlermeldungen oder URLs. RLS und Rechte in Migration
// 0063.
export const callbackTickets = pgTable(
  'callback_tickets',
  {
    tenantId: uuid('tenant_id').notNull(),
    id: uuid('id').notNull(),
    // Interne Kennung des Gespraechs, nie die Rufnummer und nie die Anruf-ID eines Anbieters.
    conversationRef: uuid('conversation_ref').notNull(),
    // Dieselbe Liste wie `CallbackReasonSchema`.
    reason: text('reason').notNull(),
    callbackPhone: text('callback_phone'),
    // Suchschluessel nach `phoneKeyOf`, damit Auskunft und Loeschung den Zettel in jeder Schreibweise finden. Eine Nummer
    // ohne Schluessel wird nicht gespeichert: Der Loeschweg faende sie nie.
    callbackPhoneKey: text('callback_phone_key'),
    // Das bisher Aufgenommene (`CallbackDraftSchema`); NULL, wenn nichts da war oder sobald die Bestellung besteht.
    draft: jsonb('draft'),
    // Der Kanal schickte mehr, als hier steht (unbekanntes Gericht, unlesbare Nummer): Wer zurueckruft, fragt nach.
    incomplete: boolean('incomplete').notNull(),
    // Die Bestellung, die das Gespraech angelegt hat: Die Annahme legt sie nicht noch einmal an.
    orderId: uuid('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'callback_tickets_pk', columns: [t.tenantId, t.id] }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    foreignKey({
      name: 'callback_tickets_tenant_order_fk',
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }),
    unique('callback_tickets_tenant_conversation_uq').on(t.tenantId, t.conversationRef),
    // Auskunft und Loeschung je Rufnummer und je Bestellung.
    index('callback_tickets_tenant_phone_key_idx')
      .on(t.tenantId, t.callbackPhoneKey)
      .where(sql`callback_phone_key is not null`),
    index('callback_tickets_tenant_order_idx')
      .on(t.tenantId, t.orderId)
      .where(sql`order_id is not null`),
    check(
      'callback_tickets_reason_ck',
      sql`reason in ('asked_for_human', 'discount', 'change_or_cancel', 'complaint', 'order_status', 'allergy', 'area_exception', 'minimum_exception', 'not_understood', 'language', 'large_order', 'technical', 'preorder_too_far', 'other')`,
    ),
    check(
      'callback_tickets_phone_key_ck',
      sql`(callback_phone is null) = (callback_phone_key is null) and (callback_phone_key is null or callback_phone_key ~ '^[0-9]{1,20}$')`,
    ),
    check(
      'callback_tickets_draft_ck',
      sql`draft is null or (order_id is null and jsonb_typeof(draft) = 'object' and not (draft ?| array['note', 'contact_phone']) and not jsonb_path_exists(draft, '$.items[*].note'))`,
    ),
    check('callback_tickets_resolved_ck', sql`resolved_at is null or resolved_at >= created_at`),
  ],
);
