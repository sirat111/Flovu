import { appendOrderEvent, pgError, sql, type Tx } from '@fluvo/db';
import {
  ConfirmSettlementInputSchema,
  type ConfirmSettlementInput,
  type ConfirmSettlementResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hasCashDiscrepancy } from './settlement-rules.js';

// Kern-Befehl `confirmSettlement` (AP-024, Plan B4; FA-16 Schritt a/5/5a/5c, ADR 0023 Punkt 3/7). Die
// Inhaber-Bestaetigung ist ein GETRENNTER append-only Fakt in EINER Transaktion:
//  1. Zod am Eingang (`.strict()`) → `invalid_input`.
//  2. Nur der Inhaber darf bestaetigen → sonst `forbidden` (vor DB-Zugriff; leakt keine Existenz).
//  3. Abschluss `select … for update` sperren (shift_id, user_id, Betraege) → `not_found`.
//  4. Bereits bestaetigt? (eine Bestaetigung je Abschluss) → Eingabe mit gespeichertem Stand vergleichen:
//     gleicher `confirmed_by` UND gleiche Begruendung → `changed:false`; sonst `already_confirmed` mit
//     dem gespeicherten Stand (Review 3).
//  5. Abweichung (`hasCashDiscrepancy`) ohne Begruendung → `discrepancy_reason_required`.
//  6. Selbstbestaetigung, wenn der Bestaetigende die kassierende Person der Schicht ist (`user_id`).
//  7. INSERT `cash_settlement_confirmations` im SAVEPOINT (append-only; `discrepancy_reason` NUR hier):
//     ein gleichzeitiger zweiter Confirm (Unique-Kollision 23505) wird gefangen und ueber dieselbe
//     Vergleichslogik aufgeloest (Review 4). Danach Ereignis `counter.settlement_confirmed` (`order_id`
//     null, Payload personenfrei — NIE `comment`/`discrepancy_reason`). `changed:true`.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;
const CONFIRMATION_UNIQUE = 'cash_settlement_confirmations_tenant_settlement_uq';

type SettlementRow = {
  shift_id: string;
  user_id: string;
  expected_cash_cents: string | number;
  reported_cash_cents: string | number;
};

type ConfirmationRow = {
  confirmed_by: string;
  self_confirmed: boolean;
  closed_with_discrepancy: boolean;
  discrepancy_reason: string | null;
};

export async function confirmSettlement(
  tx: Tx,
  input: ConfirmSettlementInput,
  deps: Clock & IdSource,
): Promise<ConfirmSettlementResult> {
  const parsed = ConfirmSettlementInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Geldrecht: nur der Inhaber (FA-16-T11). Vor dem DB-Zugriff.
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // KEIN `for update`: `cash_settlements` ist append-only (nur SELECT/INSERT fuer die Laufzeitrolle,
  // kein UPDATE-Recht → FOR UPDATE scheitert mit 42501). Die Serialisierung/Idempotenz gibt die
  // `unique (tenant_id, settlement_id)` auf `cash_settlement_confirmations` (zweite Bestaetigung → 23505,
  // hier ueber die Vorabpruefung `changed:false`).
  const settlementRes = await tx.execute<SettlementRow>(sql`
    select shift_id, user_id, expected_cash_cents, reported_cash_cents
      from cash_settlements where id = ${data.settlement_id}
  `);
  const settlement = settlementRes.rows[0];
  if (settlement === undefined) return { ok: false, error: 'not_found' };

  // Bestehende Bestaetigung → gegen die Eingabe vergleichen (changed:false) oder `already_confirmed`.
  const resolveExisting = (row: ConfirmationRow): ConfirmSettlementResult => {
    const sameWho = row.confirmed_by === data.confirmed_by;
    const sameReason = (row.discrepancy_reason ?? undefined) === data.discrepancy_reason;
    if (sameWho && sameReason) {
      return {
        ok: true,
        settlement_id: data.settlement_id,
        self_confirmed: row.self_confirmed,
        closed_with_discrepancy: row.closed_with_discrepancy,
        changed: false,
      };
    }
    return {
      ok: false,
      error: 'already_confirmed',
      settlement_id: data.settlement_id,
      self_confirmed: row.self_confirmed,
      closed_with_discrepancy: row.closed_with_discrepancy,
    };
  };

  const findExisting = async (): Promise<ConfirmationRow | undefined> => {
    const res = await tx.execute<ConfirmationRow>(sql`
      select confirmed_by, self_confirmed, closed_with_discrepancy, discrepancy_reason
        from cash_settlement_confirmations where settlement_id = ${data.settlement_id}
    `);
    return res.rows[0];
  };

  const existing = await findExisting();
  if (existing !== undefined) return resolveExisting(existing);

  const closedWithDiscrepancy = hasCashDiscrepancy(
    Number(settlement.expected_cash_cents),
    Number(settlement.reported_cash_cents),
  );
  // Abschluss mit Abweichung nur mit Begruendung (FA-16-T10).
  if (closedWithDiscrepancy && data.discrepancy_reason === undefined) {
    return { ok: false, error: 'discrepancy_reason_required' };
  }

  // Selbstbestaetigung: der Inhaber hat die Schicht selbst kassiert (FA-16-T12).
  const selfConfirmed = data.confirmed_by === settlement.user_id;

  // Insert im SAVEPOINT: ein gleichzeitiger zweiter Confirm (Unique 23505) wird gefangen → die
  // gespeicherte Bestaetigung lesen und ueber dieselbe Logik aufloesen (Review 4, Muster appendOrderEvent).
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into cash_settlement_confirmations
          (id, tenant_id, settlement_id, confirmed_by, self_confirmed, closed_with_discrepancy,
           discrepancy_reason, confirmed_at)
        values
          (${deps.newId()}, ${TENANT}, ${data.settlement_id}, ${data.confirmed_by}, ${selfConfirmed},
           ${closedWithDiscrepancy}, ${data.discrepancy_reason ?? null}, ${deps.now()})
      `);
    });
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === '23505' && constraint === CONFIRMATION_UNIQUE) {
      const raced = await findExisting();
      if (raced === undefined) {
        throw new Error('confirmSettlement: Unique-Kollision, aber keine Bestaetigung gefunden');
      }
      return resolveExisting(raced);
    }
    throw error;
  }

  // Ereignis OHNE Bestellbezug (order_id null), Payload personenfrei — NIE comment/discrepancy_reason.
  const event = await appendOrderEvent(tx, {
    type: 'counter.settlement_confirmed',
    actor: data.actor,
    payload: {
      settlement_id: data.settlement_id,
      shift_id: settlement.shift_id,
      self_confirmed: selfConfirmed,
      closed_with_discrepancy: closedWithDiscrepancy,
      expected_cash_cents: Number(settlement.expected_cash_cents),
      reported_cash_cents: Number(settlement.reported_cash_cents),
    },
  });
  if (event.status !== 'recorded') {
    throw new Error('confirmSettlement: Bestaetigungs-Ereignis wurde nicht neu aufgezeichnet');
  }

  return {
    ok: true,
    settlement_id: data.settlement_id,
    self_confirmed: selfConfirmed,
    closed_with_discrepancy: closedWithDiscrepancy,
    changed: true,
  };
}
