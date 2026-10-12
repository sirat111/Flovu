import { sql, type Tx } from '@fluvo/db';
import {
  SettleShiftInputSchema,
  type SettleShiftInput,
  type SettleShiftResult,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './menu-item-commands.js';
import { hasCashDiscrepancy } from './settlement-rules.js';

// Kern-Befehl `settleShift` (AP-024, Plan B4; FA-16 Schritt a, ADR 0023 Punkt 3/7). Abschluss je
// Mitarbeiter in EINER Transaktion:
//  1. Zod am Eingang (`.strict()`) → `invalid_input`.
//  2. Schicht `select … for update` sperren (serialisiert gleichzeitige Abschluesse derselben Schicht),
//     `user_id` lesen → `not_found` (RLS: fremd == unbekannt).
//  3. Bereits abgeschlossen? (eine Zeile je Schicht) → Eingabe mit gespeichertem Stand vergleichen:
//     gleicher gemeldeter Betrag UND gleicher Kommentar → `changed:false`; sonst `already_settled` mit
//     dem gespeicherten Stand (Review 3) — nie stilles Verschlucken abweichender Werte.
//  4. Soll vom SERVER aus `order_collections` der Schicht ([FEST 8]): Bargeld-Summe, Gutschein-Summe und
//     Anzahl Gutschein-Kassierungen — getrennt. Offene Bestellungen sperren NIE (FA-16-T31).
//  5. Abweichung ohne Kommentar → `comment_required` (`hasCashDiscrepancy`).
//  6. INSERT `cash_settlements` (append-only): Soll + gemeldeter Betrag + Kommentar; `user_id` = Person
//     der Schicht, `reported_by` = meldende Person. SCHLIESST die Schicht (`status='closed'`, `ended_at`),
//     damit eine Kassierung NACH dem Abschluss abgelehnt wird (`recordCollection` → `no_active_shift`)
//     und kein stiller Schwund entsteht (Review 2). `changed:true`.

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

// Type-Alias (nicht interface), damit der generische execute<…>-Constraint Record<string, unknown>
// erfuellt ist (Muster append-order-event.ts).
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

  const shiftRes = await tx.execute<{ user_id: string }>(
    sql`select user_id from staff_shifts where id = ${data.shift_id} for update`,
  );
  const shift = shiftRes.rows[0];
  if (shift === undefined) return { ok: false, error: 'not_found' };

  // Wiederholung: Eingabe mit gespeichertem Stand vergleichen (Review 3).
  const existingRes = await tx.execute<SettlementRow>(sql`
    select id, expected_cash_cents, expected_voucher_cents, voucher_count, reported_cash_cents,
           comment, reported_by
      from cash_settlements where shift_id = ${data.shift_id}
  `);
  const existing = existingRes.rows[0];
  if (existing !== undefined) {
    const sameReport = Number(existing.reported_cash_cents) === data.reported_cash_cents;
    const sameComment = (existing.comment ?? undefined) === data.comment;
    // Auch die meldende Person muss uebereinstimmen (wie `confirmed_by` bei confirmSettlement) —
    // gleiche Zahlen von einer ANDEREN Person sind kein harmloser Doppeltipp (Review P2-3).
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
    // Inhaltlich andere Meldung auf einen bereits geschlossenen Abschluss → typisiert abgelehnt (nie
    // stumm), mit dem gespeicherten Stand im Ergebnis.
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

  // Soll vom Server: Bargeld- und Gutschein-Summe + Anzahl Gutschein-Kassierungen dieser Schicht.
  const sollRes = await tx.execute<{
    expected_cash_cents: string | number;
    expected_voucher_cents: string | number;
    voucher_count: string | number;
  }>(sql`
    select coalesce(sum(cash_cents), 0) as expected_cash_cents,
           coalesce(sum(voucher_cents), 0) as expected_voucher_cents,
           count(*) filter (where voucher_cents > 0) as voucher_count
      from order_collections where shift_id = ${data.shift_id}
  `);
  const soll = sollRes.rows[0];
  if (soll === undefined) throw new Error('settleShift: Soll-Abfrage ohne Zeile');
  const expectedCashCents = Number(soll.expected_cash_cents);
  const expectedVoucherCents = Number(soll.expected_voucher_cents);
  const voucherCount = Number(soll.voucher_count);

  // Abweichung (mehr oder weniger als Soll) ohne Kommentar ist nicht absendbar (FA-16-T8).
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

  // Schicht schliessen (spaltenbeschraenktes UPDATE (status, ended_at)) — danach keine Kassierung mehr
  // (recordCollection → no_active_shift), kein stiller Schwund nach dem Abschluss (Review 2). Die Schicht
  // ist oben mit `for update` gesperrt; 0 betroffene Zeilen waere eine verletzte, geldkritische
  // Invariante → laut werfen (Muster writeTransition.assertAffected, Review P2-2), kein stilles Nichtstun.
  const closed = await tx.execute(
    sql`update staff_shifts set status = 'closed', ended_at = ${now} where id = ${data.shift_id}`,
  );
  if ((closed.rowCount ?? 0) === 0) {
    throw new Error(
      'settleShift: Schicht-Schliessen ohne Wirkung trotz Sperre (Invariante verletzt)',
    );
  }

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
