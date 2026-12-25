import type { Tx } from '@fluvo/db';
import type { OpeningCheck } from '@fluvo/schemas';
import { businessDateFor, businessDayBoundsForDate } from './business-date.js';
import { readBusinessDayClosed } from './business-day-gate.js';
import { resolveOpeningFrom, resolveOpeningNow } from './opening-state.js';
import type { OrderCheckContext } from './order-check-context.js';
import { readTenantClock } from './tenant-clock.js';

// Ob jetzt geoeffnet ist: die Uhr hereingereicht, die Zeitzone aus dem Restaurant. Liest nur. Ein abgeschlossener
// Geschaeftstag zaehlt wie geschlossen, auch in einem laufenden Fenster: Er nimmt keine Bestellung mehr an (Q50), und der
// Anrufer soll das vorher erfahren, nicht nach der ganzen Bestellung.
export async function checkOpeningState(
  tx: Tx,
  ctx: Pick<OrderCheckContext, 'now'>,
): Promise<OpeningCheck> {
  const { timezone, business_day_cutoff: cutoff } = await readTenantClock(tx);
  const businessDate = businessDateFor(ctx.now, timezone, cutoff);
  if (await readBusinessDayClosed(tx, businessDate)) {
    const { end } = businessDayBoundsForDate(businessDate, timezone, cutoff);
    return closedUntil(await resolveOpeningFrom(tx, timezone, end), timezone);
  }
  const opening = await resolveOpeningNow(tx, timezone, ctx.now);
  return opening.open
    ? { outcome: 'open', next_step: 'proceed', open_until: opening.open_until }
    : closedUntil(opening.reopens_at, timezone);
}

// `reopensAt` ist UTC; gesprochen wird es erst im Kanal, in der Zeitzone des Restaurants.
function closedUntil(reopensAt: string | null, timezone: string): OpeningCheck {
  return { outcome: 'closed', next_step: 'inform_closed', reopens_at: reopensAt, timezone };
}
