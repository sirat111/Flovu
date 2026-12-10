import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenants } from './tenants.js';

// Angebot mit Nummer (ADR 0070): ein gerechneter Entwurf je Zeile, gebunden an Restaurant und Gespraech. Der Entwurf hat
// die Form der `createOrder`-Eingabe ohne Akteur, Kanal und Schluessel und traegt Name, Adresse und Rufnummer
// (Klasse a, ADR 0016); die Summe ist der zahlbare Betrag derselben Rechnung. Nur das juengste Angebot eines Gespraechs
// gilt, aeltere tragen `superseded_at`. Kurzlebig: geloescht am Ende des Gespraechs oder nach Ablauf vom Aufraeum-Takt,
// nie in Ereignissen, Logs, Fehlermeldungen oder URLs. RLS und Rechte in Migration 0056.
export const orderQuotes = pgTable(
  'order_quotes',
  {
    tenantId: uuid('tenant_id').notNull(),
    id: uuid('id').notNull(),
    // Interne Kennung des Gespraechs, nie die Rufnummer.
    conversationRef: uuid('conversation_ref').notNull(),
    draft: jsonb('draft').notNull(),
    totalCents: integer('total_cents').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    // Die zugesagte Zeit in Minuten, wie sie vorgelesen wird; NULL, wenn das Angebot keine Zeit zusagt. Die Bestellung
    // aus dem Angebot uebernimmt sie als `orders.quoted_minutes`.
    promisedMinutes: integer('promised_minutes'),
  },
  (t) => [
    primaryKey({ name: 'order_quotes_pk', columns: [t.tenantId, t.id] }),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }),
    // Das juengste Angebot eines Gespraechs und das Verwerfen am Gespraechsende.
    index('order_quotes_tenant_conversation_idx').on(t.tenantId, t.conversationRef),
    // Hoechstens ein gueltiges Angebot je Gespraech.
    uniqueIndex('order_quotes_tenant_conversation_valid_uq')
      .on(t.tenantId, t.conversationRef)
      .where(sql`superseded_at is null`),
    // Der Aufraeum-Takt je Restaurant.
    index('order_quotes_tenant_expires_idx').on(t.tenantId, t.expiresAt),
    check('order_quotes_total_ck', sql`total_cents >= 0`),
    check('order_quotes_promised_minutes_ck', sql`promised_minutes > 0`),
    check('order_quotes_expiry_ck', sql`expires_at > created_at`),
    // Hoechstens zehn Minuten (`ORDER_QUOTE_VALIDITY_SECONDS`).
    check('order_quotes_validity_ck', sql`expires_at <= created_at + interval '10 minutes'`),
    check('order_quotes_superseded_ck', sql`superseded_at is null or superseded_at >= created_at`),
    // Der Entwurf ist immer ein Objekt, nie eine Liste, ein Text oder `null` als JSON.
    check('order_quotes_draft_ck', sql`jsonb_typeof(draft) = 'object'`),
  ],
);
