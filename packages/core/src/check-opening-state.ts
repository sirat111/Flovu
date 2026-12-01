import type { Tx } from '@fluvo/db';
import type { OpeningCheck } from '@fluvo/schemas';
import { resolveOpeningNow } from './opening-state.js';
import type { OrderCheckContext } from './order-check-context.js';
import { readTenantClock } from './tenant-clock.js';

// Ob jetzt geoeffnet ist: die Uhr hereingereicht, die Zeitzone aus dem Restaurant. Liest nur.
export async function checkOpeningState(
  tx: Tx,
  ctx: Pick<OrderCheckContext, 'now'>,
): Promise<OpeningCheck> {
  const { timezone } = await readTenantClock(tx);
  const opening = await resolveOpeningNow(tx, timezone, ctx.now);
  if (opening.open) {
    return { outcome: 'open', next_step: 'proceed', open_until: opening.open_until };
  }
  // `reopens_at` ist UTC; gesprochen wird es erst im Kanal, in der Zeitzone des Restaurants.
  return {
    outcome: 'closed',
    next_step: 'inform_closed',
    reopens_at: opening.reopens_at,
    timezone,
  };
}
