import { sql, type Tx } from '@fluvo/db';
import {
  SettleShiftInputSchema,
  type SettleShiftInput,
  type SettleShiftResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { hasCashDiscrepancy } from './settlement-rules.js';
import { assertAffected, TENANT } from './sql-helpers.js';

// Kassenabschluss je Mitarbeiter-Schicht (ADR 0023). Das Soll rechnet der Server aus den Kassierungen
// der Schicht, nie der Client. Offene Bestellungen blockieren den Abschluss nicht (FA-16).

// Type-Alias statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
type SettlementRow = {
  id: string;
  expected_cash_cents: string | number;
  expected_voucher_cents: string | number;
  voucher_count: string | number;
  reported_cash_cents: string | number;
  comment: string | null;
  reported_by: string;
};

export async function settleShift(
  tx: Tx,
  input: SettleShiftInput,
  deps: Clock & IdSource,
): Promise<SettleShiftResult> {
  const parsed = SettleShiftInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Die Sperre serialisiert gleichzeitige Abschluesse derselben Schicht.
  const shiftRes = await tx.execute<{ user_id: string }>(
    sql`select user_id from staff_shifts where tenant_id = ${TENANT} and id = ${data.shift_id} for update`,
  );
  const shift = shiftRes.rows[0];
  if (shift === undefined) return { ok: false, error: 'not_found' };

  // Wiederholung: nur eine inhaltlich gleiche Meldung gilt als harmloser Doppeltipp; abweichende Werte
  // werden nie still verschluckt.
  const existingRes = await tx.execute<SettlementRow>(sql`
    select id, expected_cash_cents, expected_voucher_cents, voucher_count, reported_cash_cents,
           comment, reported_by
      from cash_settlements where tenant_id = ${TENANT} and shift_id = ${data.shift_id}
  `);
  const existing = existingRes.rows[0];
  if (existing !== undefined) {
    const sameReport = Number(existing.reported_cash_cents) === data.reported_cash_cents;
    const sameComment = (existing.comment ?? undefined) === data.comment;
    // Gleiche Zahlen von einer anderen Person sind kein Doppeltipp.
    const sameReporter = existing.reported_by === data.reported_by;
    if (sameReport && sameComment && sameReporter) {
      return {
        ok: true,
        settlement_id: existing.id,
        expected_cash_cents: Number(existing.expected_cash_cents),
        expected_voucher_cents: Number(existing.expected_voucher_cents),
        voucher_count: Number(existing.voucher_count),
        reported_cash_cents: Number(existing.reported_cash_cents),
        changed: false,
      };
    }
    return {
      ok: false,
      error: 'already_settled',
      settlement_id: existing.id,
      expected_cash_cents: Number(existing.expected_cash_cents),
      expected_voucher_cents: Number(existing.expected_voucher_cents),
      voucher_count: Number(existing.voucher_count),
      reported_cash_cents: Number(existing.reported_cash_cents),
    };
  }

  const sollRes = await tx.execute<{
    expected_cash_cents: string | number;
    expected_voucher_cents: string | number;
    voucher_count: string | number;
  }>(sql`
    select coalesce(sum(cash_cents), 0) as expected_cash_cents,
           coalesce(sum(voucher_cents), 0) as expected_voucher_cents,
           count(*) filter (where voucher_cents > 0) as voucher_count
      from order_collections where tenant_id = ${TENANT} and shift_id = ${data.shift_id}
  `);
  const soll = sollRes.rows[0];
  if (soll === undefined) throw new Error('settleShift: Soll-Abfrage ohne Zeile');
  const expectedCashCents = Number(soll.expected_cash_cents);
  const expectedVoucherCents = Number(soll.expected_voucher_cents);
  const voucherCount = Number(soll.voucher_count);

  // Auch ein Ueberschuss ist eine Abweichung und braucht einen Kommentar (FA-16).
  if (
    hasCashDiscrepancy(expectedCashCents, data.reported_cash_cents) &&
    data.comment === undefined
  ) {
    return { ok: false, error: 'comment_required' };
  }

  const now = deps.now();
  const settlementId = deps.newId();
  await tx.execute(sql`
    insert into cash_settlements
      (id, tenant_id, shift_id, user_id, expected_cash_cents, expected_voucher_cents,
       voucher_count, reported_cash_cents, comment, settled_at, reported_by)
    values
      (${settlementId}, ${TENANT}, ${data.shift_id}, ${shift.user_id}, ${expectedCashCents},
       ${expectedVoucherCents}, ${voucherCount}, ${data.reported_cash_cents},
       ${data.comment ?? null}, ${now}, ${data.reported_by})
  `);

  // Die Schicht schliessen, damit eine Kassierung nach dem Abschluss abgelehnt wird und kein Geld am
  // Abschluss vorbei verschwindet. 0 Zeilen trotz Sperre ist eine verletzte Invariante.
  const closed = await tx.execute(
    sql`update staff_shifts set status = 'closed', ended_at = ${now} where id = ${data.shift_id}`,
  );
  assertAffected(
    closed,
    'settleShift: Schicht-Schliessen ohne Wirkung trotz Sperre (Invariante verletzt)',
  );

  return {
    ok: true,
    settlement_id: settlementId,
    expected_cash_cents: expectedCashCents,
    expected_voucher_cents: expectedVoucherCents,
    voucher_count: voucherCount,
    reported_cash_cents: data.reported_cash_cents,
    changed: true,
  };
}
