import { randomUUID } from 'node:crypto';
import { readLargeOrderSettings, setLargeOrderSettings } from '@fluvo/core';
import { runAsTenant } from '@fluvo/db/testing';
import { withTenant } from '@fluvo/db';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Große Bestellung am Telefon (FA-01 9b): Über der Grenze des Restaurants übergibt die KI an einen Menschen und legt
// nichts an. Bleibt genug Vorlauf, nimmt sie sie als Vorbestellung selbst auf. Beide Werte stellt der Inhaber ein.

const TIME = '19:00';
const TIME_ZONE = 'Europe/Berlin';
// Übermorgen um 19 Uhr sind es immer mehr als 24 Stunden.
const DAYS_AHEAD = 2;
const MS_PER_DAY = 86_400_000;
const OWN_THRESHOLD = 10;

export interface LargeOrderSteps {
  readonly tenantId: string;
  readonly now: Date;
  // Bestellt so viele Pizzen zum Abholen, mit den Angaben zur Wunschzeit.
  readonly ask: (
    callId: string,
    quantity: number,
    said?: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly order: (callId: string, quoteId: string) => Promise<unknown>;
  readonly outcomeText: (answer: unknown) => string;
}

function field(row: unknown, key: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, key) : undefined;
}

const text = (row: unknown, key: string): string => String(field(row, key) ?? '');
const outcome = (answer: unknown): string => text(field(answer, 'result'), 'outcome');
const newCall = (): string => `call_demo_${randomUUID().replaceAll('-', '')}`;
const isHandedOver = (answer: unknown): boolean =>
  outcome(answer) === 'large_order' && field(answer, 'next_step') === 'hand_to_human';

export async function demoLargeOrderCall(
  migrator: Migrator,
  ui: DemoUi,
  steps: LargeOrderSteps,
): Promise<void> {
  const { tenantId, now, ask, order, outcomeText } = steps;
  const orderCount = () =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: number }>('select count(*)::int as n from orders');
      return res.rows[0]?.n ?? -1;
    });

  const bounds = await withTenant(tenantId, (tx) => readLargeOrderSettings(tx));
  ui.print(
    `\n   (y6) Große Bestellung. Eingestellt: bis ${bounds.threshold_items} Artikel nimmt die KI selbst an, darüber nur mit ${bounds.lead_hours} Stunden Vorlauf.`,
  );
  const allowed = await ask(newCall(), bounds.threshold_items);
  ui.print(`       ${bounds.threshold_items} Pizzen für sofort: ${outcomeText(allowed)}`);
  ui.check(outcome(allowed) === 'ok', 'Genau an der Grenze nimmt die KI noch selbst an');

  const large = bounds.threshold_items + 1;
  const callId = newCall();
  const before = await orderCount();
  const refused = await ask(callId, large);
  ui.print(`       ${large} Pizzen für sofort: ${outcomeText(refused)}`);
  ui.print(`       Die KI sagt: „${text(refused, 'say')}“`);
  ui.check(
    isHandedOver(refused) && (await orderCount()) === before,
    'Übergabe an einen Menschen: kein Angebot, keine Bestellung, kein Bon',
  );

  const weekday = new Intl.DateTimeFormat('de-DE', { timeZone: TIME_ZONE, weekday: 'long' }).format(
    new Date(now.getTime() + DAYS_AHEAD * MS_PER_DAY),
  );
  ui.print(`       „Dann für ${weekday}, 19 Uhr.“ Im selben Anruf, dieselben ${large} Pizzen.`);
  const quoted = await ask(callId, large, {
    requested_day: weekday.toLowerCase(),
    requested_time: TIME,
  });
  const done = await order(callId, text(field(quoted, 'result'), 'quote_id'));
  ui.print(`       Ja; create_order: ${outcomeText(done)}, Satz: „${text(done, 'say')}“`);
  ui.check(
    outcome(done) === 'ordered' && (await orderCount()) === before + 1,
    'Mit genug Vorlauf nimmt die KI die große Bestellung selbst an, als Vorbestellung zum Quittieren',
  );

  await withTenant(tenantId, (tx) =>
    setLargeOrderSettings(tx, {
      threshold_items: OWN_THRESHOLD,
      lead_hours: bounds.lead_hours,
      role: 'owner',
      actor: `user:${randomUUID()}`,
    }),
  );
  ui.print(`       Der Inhaber senkt die Grenze auf ${OWN_THRESHOLD} Artikel.`);
  const own = await ask(newCall(), OWN_THRESHOLD + 1);
  ui.print(`       ${OWN_THRESHOLD + 1} Pizzen für sofort: ${outcomeText(own)}`);
  ui.check(isHandedOver(own), 'Die neue Grenze gilt ab dem nächsten Anruf');
}
