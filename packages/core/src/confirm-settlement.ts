import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ConfirmSettlementInputSchema,
  type ConfirmSettlementInput,
  type ConfirmSettlementResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { hasCashDiscrepancy } from './settlement-rules.js';
import { assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Die Inhaber-Bestaetigung eines Kassenabschlusses ist ein eigener append-only Fakt neben dem
// Abschluss (ADR 0023). Der Abschluss selbst wird nicht gesperrt; je Abschluss gibt es hoechstens eine
// Bestaetigung, das erzwingt der Unique-Index auf `cash_settlement_confirmations`. Die Begruendung
// einer Abweichung steht nur dort, nie im Ereignis.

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

  // Vor dem DB-Zugriff, damit die Antwort nichts ueber die Existenz des Abschlusses verraet.
  if (data.role !== 'owner') return { ok: false, error: 'forbidden' };

  // Kein FOR UPDATE: die Laufzeitrolle hat auf `cash_settlements` kein UPDATE-Recht (append-only),
  // FOR UPDATE scheiterte mit 42501. Gleichzeitige Bestaetigungen serialisiert stattdessen der
  // Unique-Index auf `cash_settlement_confirmations`.
  const settlementRes = await tx.execute<SettlementRow>(sql`
    select shift_id, user_id, expected_cash_cents, reported_cash_cents
      from cash_settlements where tenant_id = ${TENANT} and id = ${data.settlement_id}
  `);
  const settlement = settlementRes.rows[0];
  if (settlement === undefined) return { ok: false, error: 'not_found' };

  // Gleiche Person und gleiche Begruendung gelten als Wiederholung (`changed:false`), alles andere als
  // `already_confirmed`.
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
        from cash_settlement_confirmations where tenant_id = ${TENANT} and settlement_id = ${data.settlement_id}
    `);
    return res.rows[0];
  };

  const existing = await findExisting();
  if (existing !== undefined) return resolveExisting(existing);

  const closedWithDiscrepancy = hasCashDiscrepancy(
    Number(settlement.expected_cash_cents),
    Number(settlement.reported_cash_cents),
  );
  if (closedWithDiscrepancy && data.discrepancy_reason === undefined) {
    return { ok: false, error: 'discrepancy_reason_required' };
  }

  // Der Inhaber hat die Schicht selbst kassiert; erlaubt, aber kenntlich gemacht (FA-16).
  const selfConfirmed = data.confirmed_by === settlement.user_id;

  // SAVEPOINT, damit eine Unique-Kollision durch eine gleichzeitige Bestaetigung die aeussere
  // Transaktion nicht abbricht; sie wird ueber dieselbe Vergleichslogik aufgeloest.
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
    if (isUniqueViolation(error, CONFIRMATION_UNIQUE)) {
      const raced = await findExisting();
      if (raced === undefined) {
        throw new Error('confirmSettlement: Unique-Kollision, aber keine Bestaetigung gefunden');
      }
      return resolveExisting(raced);
    }
    throw error;
  }

  // Ohne Bestellbezug; Payload personenfrei, nie Kommentar oder Begruendung (Freitext).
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
  assertRecorded(event, 'confirmSettlement: Bestaetigungs-Ereignis wurde nicht neu aufgezeichnet');

  return {
    ok: true,
    settlement_id: data.settlement_id,
    self_confirmed: selfConfirmed,
    closed_with_discrepancy: closedWithDiscrepancy,
    changed: true,
  };
}
