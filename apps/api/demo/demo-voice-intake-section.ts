import { readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { seedOpeningHours, seedTenant, seedUser } from '@fluvo/db/testing';
import { readAiIntakeState, setAiIntake, type SetAiIntakeResult } from '@fluvo/module-voice';
import type { AiIntakeState, OwnerLogEntry, UserRole } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Abschnitt „KI-Annahme an/aus“ der Vorfuehrung (FA-13): Ob die Telefon-KI abnimmt, entscheidet Code aus Schalter und
// Oeffnungszeiten, nie das Sprachmodell. Gezeigt mit dem echten Befehl `setAiIntake` (als Inhaber und als Annahme) und
// dem Lesen `readAiIntakeState` mit gestellter Uhr; das Protokoll des Inhabers kommt aus `readOwnerLog`. Zwei erfundene
// Restaurants: Der Schalter des einen wirkt nie auf das andere.

const TIMEZONE = 'Europe/Berlin';
// Dienstag, 15. Dezember 2026 (Winterzeit, Berlin = UTC+1).
const DAY = '2026-12-15';
const LUNCH = { openTime: '11:30', closeTime: '14:30' } as const;
const EVENING = { openTime: '17:00', closeTime: '22:00' } as const;

function berlin(time: string): Date {
  return new Date(`${DAY}T${time}:00.000+01:00`);
}

const TIME_FORMAT = new Intl.DateTimeFormat('de-DE', {
  timeZone: TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
});
const DATE_FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE });

// Wann das Restaurant wieder oeffnet, in seiner Zeitzone und relativ zum gestellten Tag.
function reopensText(reopensAt: string | null): string {
  if (reopensAt === null) return 'keine Öffnung in Sicht';
  const at = new Date(reopensAt);
  const day = DATE_FORMAT.format(at) === DAY ? 'heute' : 'morgen';
  return `öffnet wieder ${day} um ${TIME_FORMAT.format(at)} Uhr`;
}

function stateText(state: AiIntakeState): string {
  switch (state.decision) {
    case 'switched_off':
      return 'KI aus (Schalter steht auf aus)';
    case 'active':
      return state.opening.outcome === 'open'
        ? `KI nimmt ab (geöffnet bis ${state.opening.open_until} Uhr)`
        : 'KI nimmt ab';
    case 'closed':
      return state.opening.outcome === 'closed'
        ? `KI nimmt nicht ab: geschlossen, ${reopensText(state.opening.reopens_at)}`
        : 'KI nimmt nicht ab: geschlossen';
  }
}

interface Restaurant {
  readonly id: string;
  readonly owner: string;
  readonly annahme: string;
}

const OWNER_NAME = 'Inhaberin Probe (erfunden)';
const ANNAHME_NAME = 'Annahme Probe (erfunden)';

async function seedRestaurant(migrator: Migrator, name: string): Promise<Restaurant> {
  const { id } = await seedTenant(migrator, { name, timezone: TIMEZONE });
  // Jeden Tag mit Mittagspause: 11:30–14:30 und 17:00–22:00.
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await seedOpeningHours(migrator, id, { weekday, ...LUNCH });
    await seedOpeningHours(migrator, id, { weekday, ...EVENING });
  }
  const ownerId = await seedUser(migrator, id, {
    role: 'owner',
    pinHash: null,
    displayName: OWNER_NAME,
  });
  const annahmeId = await seedUser(migrator, id, {
    role: 'annahme',
    pinHash: null,
    displayName: ANNAHME_NAME,
  });
  return { id, owner: `user:${ownerId}`, annahme: `user:${annahmeId}` };
}

function readState(tenantId: string, time: string): Promise<AiIntakeState> {
  return withTenant(tenantId, (tx) => readAiIntakeState(tx, berlin(time)));
}

function switchAi(
  tenantId: string,
  enabled: boolean,
  role: UserRole,
  actor: string,
): Promise<SetAiIntakeResult> {
  return withTenant(tenantId, (tx) => setAiIntake(tx, { enabled, role, actor }));
}

async function intakeLog(tenantId: string): Promise<readonly OwnerLogEntry[]> {
  const log = await withTenant(tenantId, (tx) => readOwnerLog(tx, { area: 'ki_stop', limit: 50 }));
  return [...log.page.entries].reverse();
}

const ROLE_TEXT: Record<UserRole, string> = { owner: 'Inhaber', annahme: 'Annahme' };

function logLine(entry: OwnerLogEntry): string {
  const what =
    entry.change.type === 'voice_intake.switched'
      ? entry.change.to
        ? 'KI-Annahme eingeschaltet'
        : 'KI-Annahme ausgeschaltet'
      : entry.change.type;
  const role = entry.actor.role === null ? '' : `, ${ROLE_TEXT[entry.actor.role]}`;
  return `${what} — von ${entry.actor.name ?? 'unbekannt'}${role}`;
}

export async function demoVoiceIntake(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    81,
    'KI-Annahme an/aus',
    'Der Inhaber oder die Annahme schaltet die Telefon-KI ein oder aus. Ob die KI einen Anruf annimmt, entscheidet flovu mit festen Regeln: Schalter an UND Restaurant gerade geöffnet. Neue Restaurants starten mit „aus“. Jedes Umschalten steht im Protokoll des Inhabers, mit Namen. Das Restaurant hat mittags Pause; die Uhr ist gestellt (Dienstag, Zeitzone Berlin). Ein zweites Restaurant zeigt, dass der Schalter nur für das eigene Restaurant gilt.',
  );

  const a = await seedRestaurant(migrator, 'Pizzeria Schalter A (erfunden)');
  const b = await seedRestaurant(migrator, 'Pizzeria Schalter B (erfunden)');
  ui.print(
    `\n   Öffnungszeiten beider Restaurants: ${LUNCH.openTime}–${LUNCH.closeTime} und ${EVENING.openTime}–${EVENING.closeTime} Uhr.`,
  );

  // (1) Ohne Einstellung
  ui.print('\n   (1) Neues Restaurant, noch nichts eingestellt — 12:00 Uhr:');
  const initial = await readState(a.id, '12:00');
  ui.print(`       12:00 → ${stateText(initial)}`);
  ui.check(
    initial.decision === 'switched_off' && !initial.switched_on,
    'Ohne Einstellung ist die KI aus, obwohl das Restaurant geöffnet hat',
  );

  // (2) Einschalten als Inhaber
  ui.print('\n   (2) Der Inhaber schaltet die KI ein:');
  const on = await switchAi(a.id, true, 'owner', a.owner);
  ui.check(on.ok && on.changed, 'Eingeschaltet; flovu hat die Änderung angenommen');
  const afterOn = await intakeLog(a.id);
  ui.check(
    afterOn.length === 1 &&
      afterOn[0] !== undefined &&
      logLine(afterOn[0]).includes('eingeschaltet'),
    'Im Protokoll des Inhabers steht ein Eintrag: „KI-Annahme eingeschaltet“',
  );

  // (3) Feste Uhrzeiten
  ui.print('\n   (3) Was die KI im Lauf des Tages tut (Schalter an):');
  ui.print('       Uhrzeit → Ergebnis');
  const expected: ReadonlyArray<{
    readonly time: string;
    readonly decision: AiIntakeState['decision'];
    readonly reopens?: string;
  }> = [
    { time: '12:00', decision: 'active' },
    { time: '15:30', decision: 'closed', reopens: 'öffnet wieder heute um 17:00 Uhr' },
    { time: '18:00', decision: 'active' },
    { time: '23:00', decision: 'closed', reopens: 'öffnet wieder morgen um 11:30 Uhr' },
  ];
  let allAsExpected = true;
  for (const row of expected) {
    const state = await readState(a.id, row.time);
    ui.print(`       ${row.time} → ${stateText(state)}`);
    const reopensOk =
      row.reopens === undefined ||
      (state.opening.outcome === 'closed' && reopensText(state.opening.reopens_at) === row.reopens);
    if (state.decision !== row.decision || !reopensOk) allAsExpected = false;
  }
  ui.check(
    allAsExpected,
    'Mittags und abends nimmt die KI ab; in der Pause und nach Feierabend nicht, mit der nächsten Öffnung',
  );

  // (4) Ausschalten als Annahme
  ui.print('\n   (4) Die Annahme schaltet die KI aus — 18:00 Uhr, das Restaurant hat geöffnet:');
  const off = await switchAi(a.id, false, 'annahme', a.annahme);
  ui.check(off.ok && off.changed, 'Ausgeschaltet; die Annahme darf das auch');
  const afterOff = await readState(a.id, '18:00');
  ui.print(`       18:00 → ${stateText(afterOff)}`);
  ui.check(
    afterOff.decision === 'switched_off' && afterOff.opening.outcome === 'open',
    'Die KI ist aus, obwohl das Restaurant geöffnet hat',
  );

  // (5) Protokoll
  ui.print('\n   (5) Das Protokoll des Inhabers, Bereich „KI und Stopp“ (älteste Zeile zuerst):');
  const log = await intakeLog(a.id);
  for (const entry of log) ui.print(`       ${logLine(entry)}`);
  const changes = log.map((entry) =>
    entry.change.type === 'voice_intake.switched'
      ? `${entry.change.from}->${entry.change.to}:${entry.actor.role ?? ''}`
      : entry.change.type,
  );
  ui.check(
    changes.join(',') === 'false->true:owner,true->false:annahme',
    'Zwei Einträge: eingeschaltet vom Inhaber, ausgeschaltet von der Annahme',
  );

  // (6) Zweites Restaurant
  ui.print(
    '\n   (6) Der Inhaber von A schaltet wieder ein; das zweite Restaurant (B) hat nie geschaltet:',
  );
  const onAgain = await switchAi(a.id, true, 'owner', a.owner);
  const stateB = await readState(b.id, '12:00');
  const stateA = await readState(a.id, '12:00');
  ui.print(`       A, 12:00 → ${stateText(stateA)}`);
  ui.print(`       B, 12:00 → ${stateText(stateB)}`);
  const logB = await intakeLog(b.id);
  ui.check(
    onAgain.ok &&
      stateA.decision === 'active' &&
      stateB.decision === 'switched_off' &&
      logB.length === 0,
    'Der Schalter von A wirkt nicht auf B: B bleibt aus und hat keinen Protokolleintrag',
  );
}
