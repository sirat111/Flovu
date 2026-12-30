import { randomUUID } from 'node:crypto';
import { runAsTenant, seedClosure } from '@fluvo/db/testing';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Vorbestellung am Telefon (FA-01 3b): Der Anrufer nennt Tag und Uhrzeit, das Datum rechnet flovu nach der Uhr des
// Restaurants. Fehlt etwas oder ist geschlossen, fragt die KI nach; mehr als eine Woche im Voraus geht an einen Menschen.

const TIME = '19:00';
const TIME_ZONE = 'Europe/Berlin';
const HOLIDAY_IN_DAYS = 3;
const MS_PER_DAY = 86_400_000;

export interface RequestedTimeSteps {
  readonly tenantId: string;
  readonly now: Date;
  // Bestellt zwei Pizzen zum Abholen, mit den Angaben zur Wunschzeit.
  readonly ask: (callId: string, said: Record<string, unknown>) => Promise<unknown>;
  readonly order: (callId: string, quoteId: string) => Promise<unknown>;
  readonly outcomeText: (answer: unknown) => string;
}

function field(row: unknown, key: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, key) : undefined;
}

const text = (row: unknown, key: string): string => String(field(row, key) ?? '');
const outcome = (answer: unknown): string => text(field(answer, 'result'), 'outcome');
const newCall = (): string => `call_demo_${randomUUID().replaceAll('-', '')}`;

// Kalendertag im Restaurant, `days` Tage nach heute, als `YYYY-MM-DD` und als Wochentag.
function dayAhead(now: Date, days: number): { readonly date: string; readonly weekday: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
  const at = new Date(Date.parse(`${today}T00:00:00.000Z`) + days * MS_PER_DAY);
  const weekday = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long' }).format(at);
  return { date: at.toISOString().slice(0, 10), weekday };
}

export async function demoRequestedTimeCall(
  migrator: Migrator,
  ui: DemoUi,
  steps: RequestedTimeSteps,
): Promise<void> {
  const { tenantId, now, ask, order, outcomeText } = steps;
  const callId = newCall();
  ui.print('\n   (y5) Vorbestellung: „Zwei Pizzen zum Abholen, um 19 Uhr.“ Den Tag sagt er nicht.');
  const dayless = await ask(callId, { requested_time: '19 Uhr' });
  ui.print(`       Ergebnis: ${outcomeText(dayless)}, die KI sagt: „${text(dayless, 'say')}“`);
  ui.check(outcome(dayless) === 'day_missing', 'Rückfrage nach dem Tag, kein Angebot, kein Raten');

  const tomorrow = dayAhead(now, 1);
  ui.print('       „Morgen.“ Die KI schickt den Tag als Wort, nie ein Datum.');
  const quoted = await ask(callId, { requested_day: 'tomorrow', requested_time: '19 Uhr' });
  const summary = text(quoted, 'summary');
  ui.print(`       Satz: „${summary}“`);
  ui.check(
    summary.includes(`als Vorbestellung zur Abholung am ${tomorrow.weekday}, dem `) &&
      summary.includes(`um ${TIME} Uhr`) &&
      !summary.includes('Minuten'),
    'Die Zusammenfassung nennt Wochentag, Datum und Uhrzeit, keine Minuten',
  );
  const done = await order(callId, text(field(quoted, 'result'), 'quote_id'));
  ui.print(`       Ja; create_order: ${outcomeText(done)}, Satz: „${text(done, 'say')}“`);
  const stored = await runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(
      `select o.is_preorder, o.acknowledged, o.quoted_minutes,
              to_char(o.requested_time at time zone $3, 'YYYY-MM-DD HH24:MI') as requested
         from voice_calls c join orders o on o.id = c.order_id and o.tenant_id = $2
        where c.provider_call_id = $1 and c.tenant_id = $2`,
      [callId, tenantId, TIME_ZONE],
    );
    return res.rows[0];
  });
  ui.check(
    outcome(done) === 'ordered' &&
      text(stored, 'requested') === `${tomorrow.date} ${TIME}` &&
      field(stored, 'is_preorder') === true &&
      field(stored, 'acknowledged') === false &&
      field(stored, 'quoted_minutes') === null,
    `Angelegt als Vorbestellung für ${tomorrow.date}, ${TIME} Uhr; die Annahme muss sie noch quittieren`,
  );

  const dayAfter = dayAhead(now, 2);
  const spoken = text(
    await ask(newCall(), { requested_day: 'day_after_tomorrow', requested_time: TIME }),
    'summary',
  );
  ui.print(`       „Übermorgen um 19 Uhr.“ Satz: „${spoken}“`);
  ui.check(
    spoken.includes(`als Vorbestellung zur Abholung am ${dayAfter.weekday}, dem `),
    `„Übermorgen“ rechnet der Server aus: ${dayAfter.weekday}, ${dayAfter.date}`,
  );

  const holiday = dayAhead(now, HOLIDAY_IN_DAYS);
  await seedClosure(migrator, tenantId, {
    kind: 'urlaub',
    dateFrom: holiday.date,
    dateTo: holiday.date,
  });
  ui.print(
    `       Ein anderer Anrufer will ${holiday.weekday}; an dem Tag ist Urlaub eingetragen.`,
  );
  const closed = await ask(newCall(), {
    requested_day: holiday.weekday.toLowerCase(),
    requested_time: TIME,
  });
  ui.print(`       Ergebnis: ${outcomeText(closed)}, die KI sagt: „${text(closed, 'say')}“`);
  ui.check(
    outcome(closed) === 'rest_day' &&
      text(closed, 'say').endsWith('Welcher Tag passt Ihnen stattdessen?'),
    'Offene Frage nach einem anderen Tag, kein Angebot; ein bloßes „Ja“ führt nicht im Kreis',
  );

  ui.print('       Der nächste fragt: „Und in drei Wochen?“');
  const later = await ask(newCall(), { requested_day: 'later' });
  ui.print(`       Ergebnis: ${outcomeText(later)}, die KI sagt: „${text(later, 'say')}“`);
  ui.check(
    outcome(later) === 'preorder_too_far' && field(later, 'next_step') === 'hand_to_human',
    'Mehr als eine Woche im Voraus: Übergabe an einen Menschen, nichts angelegt',
  );
}
