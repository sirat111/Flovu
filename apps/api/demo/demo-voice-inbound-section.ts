import { randomUUID } from 'node:crypto';
import {
  createEventRegistry,
  readTenantTransferPhone,
  runDispatchPass,
  runTimerPass,
  setTenantTransferPhone,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceSync, withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedCategory,
  seedIntakeTablet,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedTenant,
  seedVariant,
  seedVoiceAgent,
  setLastSeenAt,
} from '@fluvo/db/testing';
import {
  buildFallbackSetup,
  checkFallbackSetup,
  createVoiceAgent,
  fallbackAgentSpecOf,
  publishVoiceAgent,
  registerVoiceModule,
  RETELL_FALLBACK_TEMPLATE_VERSION,
  RETELL_TEMPLATE_VERSION,
  setAiIntake,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin, createFakeFallbackAgentAdmin } from '@fluvo/module-voice/testing';
import {
  RETELL_FALLBACK_GREETING_PREFIX,
  RETELL_FALLBACK_GREETING_SUFFIX,
  type FallbackAgentSpec,
  type RetellSharedSetup,
} from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { parseServerEnv } from '../src/server-env.js';
import { voiceInputsOf } from '../src/voice-env.js';
import { recordPauseOf } from '../src/routes/voice-intake-pause.js';
import {
  clockAt,
  postRetellSigned,
  retellSignature,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Abschnitt „Telefon-KI: Entscheidung vor dem Abheben“ der Vorführung (K28), ohne Retell-Konto: Jede Frage vor dem
// Abheben ist ein selbst signierter Aufruf an den Eingang von flovu, die Antwort kommt aus dem echten Code. Der Server
// wählt in fester Reihenfolge zwischen Bestell-Agent, Notfall-Agent, Ablehnen und leer; die Rufnummer des Anrufers geht
// nie in Antwort, Datenbank oder Log. Der Eingang ist wie beim Start verdrahtet
// (`voiceInputsOf`): KI-Schalter und zweite Nummer kommen aus dem echten Befehl und der Datenbank, die Öffnungszeit und
// das Lebenszeichen des Annahme-Tablets aus der Datenbank. Alles erfunden; Nummern aus `+49 30 23125 0xx`, der Server unter `.invalid`.

const SERVER = 'https://flovu-demo.invalid';
const INBOUND_URL = '/api/voice/retell/call-inbound';
const EVENTS_URL = '/api/voice/retell/events';
const FUNCTIONS_URL = '/api/voice/retell/functions';

// Ein Schlüssel für die Vorführung; erkennbar unecht. Die falsche Signatur in Schritt 6 rechnet mit einem anderen.
const KEY = 'key_demo_vorfuehrung_00000000000000';
const KEY_FALSCH = 'key_demo_falsch_000000000000000000';

// Dienstag 11:00 in Berlin (geöffnet 10:00–22:00) und Dienstag 23:30 in Berlin (geschlossen).
const T0 = new Date('2026-12-01T10:00:00.000Z');
const AFTER_CLOSING = new Date('2026-12-01T22:30:00.000Z');

// Ein erfundener Inhaber als Akteur der Befehle (KI-Schalter, zweite Nummer).
const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f6' } as const;

// Eine erfundene Rufnummer für den übermittelten Anrufer; eine unterdrückte Nummer meldet Retell als „anonymous“.
// ZWEITE_NUMMER ist die zweite Nummer des Restaurants A fürs Durchstellen; NUMMER_C_ALT und NUMMER_C_NEU sind die der
// Zweitnummer-Änderung in Schritt 9.
const BEKANNT = '+493023125042';
const VERBORGEN = 'anonymous';
const ZWEITE_NUMMER = '+493023125077';
const NUMMER_C_ALT = '+493023125078';
const NUMMER_C_NEU = '+493023125079';

// Die veröffentlichten Versionen der beiden Agenten.
const ORDER_VERSION = 3;
const FALLBACK_VERSION = 1;
const EMPTY = '{"call_inbound":{}}';
const FALLBACK_TIMER = 'voice_fallback_sync';
const ORDER_TIMER = 'voice_sync';
const minutes = (n: number): number => n * 60_000;

// Eine `sleep`-Naht, die nur beim Abbruch der Frist auflöst, nie von selbst: Die Frist gewinnt in der Vorführung nie, die
// Entscheidung hängt nicht von der Laufzeit ab.
function holdUntilAborted(_ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

// Alle Logzeilen und alle Meldungen an den Meldeweg, über alle Apps der Vorführung gesammelt — für die Schlussprüfung,
// dass keine Rufnummer irgendwo auftaucht.
interface Collected {
  readonly logs: string[];
  readonly reports: unknown[];
  // Die Protokolleinträge zur Pause schreibt der Server neben der Antwort her; die Vorführung wartet auf sie.
  readonly pauses: Promise<unknown>[];
}

// Baut den Server wie beim Start (`voiceInputsOf`): KI-Schalter, zweite Nummer, Öffnungszeit und Lebenszeichen des
// Annahme-Tablets liest der echte Eingang aus der Datenbank.
function buildDemoApp(at: Date, collected: Collected): FastifyInstance {
  const base = voiceInputsOf(
    { retellApiKeys: [KEY], retellSourceIps: ['127.0.0.1'] },
    parseServerEnv({}),
  );
  return buildApp({
    deps: clockAt(at),
    voice: {
      ...base,
      recordPause: (...args) => {
        const pause = recordPauseOf(...args);
        collected.pauses.push(pause);
        return pause;
      },
      sleep: holdUntilAborted,
    },
    log: {
      level: 'info',
      stream: { write: (line: string): void => void collected.logs.push(line) },
    },
    errorReporter: () => ({ report: (report): void => void collected.reports.push(report) }),
  });
}

function inboundBody(callId: string, agentId: string, fromNumber: string): string {
  return JSON.stringify({
    event: 'call_inbound',
    call_inbound: {
      call_id: callId,
      agent_id: agentId,
      agent_version: 1,
      from_number: fromNumber,
      to_number: ZWEITE_NUMMER,
    },
  });
}

function endedBody(callId: string, agentId: string, now: number): string {
  return JSON.stringify({
    event: 'call_ended',
    call: {
      call_id: callId,
      agent_id: agentId,
      call_type: 'phone_call',
      start_timestamp: now - 60_000,
      end_timestamp: now,
      duration_ms: 60_000,
      disconnection_reason: 'user_hangup',
    },
  });
}

function functionBody(
  name: string,
  args: Record<string, unknown>,
  agentId: string,
  callId: string,
): string {
  return JSON.stringify({
    name,
    args,
    call: {
      call_id: callId,
      agent_id: agentId,
      call_type: 'phone_call',
      from_number: BEKANNT,
      to_number: ZWEITE_NUMMER,
    },
  });
}

function signedPost(
  app: FastifyInstance,
  url: string,
  raw: string,
  ts: number,
  key: string = KEY,
): Promise<LightMyRequestResponse> {
  return postRetellSigned(app, url, raw, retellSignature(raw, key, ts));
}

// Schreibweisen einer Rufnummer, wie eine Durchsuchung von Log und Datenbank sie fände.
function phoneSpellings(phone: string): readonly string[] {
  const digits = phone.slice(1);
  return [phone, digits, `0${digits.slice(2)}`, digits.slice(-7)];
}

// Jeder von flovu benutzte Agent der Vorführung, mit sprechbarem Namen für die Ausgabe.
interface Agents {
  readonly order: string;
  readonly fallback: string;
}

function routeLabel(res: LightMyRequestResponse, agents: Agents): string {
  if (res.statusCode !== 200) return `HTTP ${res.statusCode}`;
  const payload = res.payload;
  if (payload === EMPTY) return 'leer';
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return 'unlesbar';
  }
  const inner =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'call_inbound') : undefined;
  if (typeof inner !== 'object' || inner === null) return 'unerwartet';
  if (Reflect.get(inner, 'reject') === true) return 'abgelehnt';
  const override = Reflect.get(inner, 'override_agent_id');
  if (override === agents.order) return 'Bestell-Agent';
  if (override === agents.fallback) return 'Notfall-Agent';
  return 'unerwartet';
}

// Die Antwort auf die Frage vor dem Abheben, geprüft gelesen: Version des Agenten und Namen der Variablen.
const AcceptedSchema = z.object({
  call_inbound: z.object({
    override_agent_version: z.number(),
    dynamic_variables: z.record(z.string(), z.string()).optional(),
  }),
});

function acceptedVersionOf(res: LightMyRequestResponse): string {
  const parsed = AcceptedSchema.safeParse(JSON.parse(res.payload));
  return parsed.success ? String(parsed.data.call_inbound.override_agent_version) : '(fehlt)';
}

function variablesOf(res: LightMyRequestResponse): string {
  const parsed = AcceptedSchema.safeParse(JSON.parse(res.payload));
  return parsed.success
    ? Object.keys(parsed.data.call_inbound.dynamic_variables ?? {}).join(', ')
    : '(fehlt)';
}

async function orderCountOf(migrator: Migrator, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query('select count(*)::int as n from orders');
    return Number((res.rows[0] as { n: number } | undefined)?.n ?? -1);
  });
}

// Wie oft im Ereignisprotokoll steht, dass die KI wegen eines stillen Tablets pausierte.
async function pauseCountOf(migrator: Migrator, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from order_events
        where tenant_id = $1 and type = 'voice_intake.device_unreachable'`,
      [tenantId],
    );
    return res.rows[0]?.n ?? -1;
  });
}

// Zählwerk der Vorführung: jeder Punkt „erwartet → bekommen ✓/✗“, ohne bei der ersten Abweichung abzubrechen.
interface Tally {
  readonly note: (label: string, expected: string, got: string) => void;
  readonly passed: () => number;
  readonly total: () => number;
}

function makeTally(ui: DemoUi): Tally {
  let passed = 0;
  let total = 0;
  return {
    note: (label, expected, got): void => {
      const ok = expected === got;
      total += 1;
      if (ok) passed += 1;
      ui.print(`   ${ok ? '✓' : '✗'} ${label}: erwartet ${expected} → bekommen ${got}`);
    },
    passed: () => passed,
    total: () => total,
  };
}

// Der KI-Schalter über den echten Befehl.
async function switchAi(tenantId: string, enabled: boolean): Promise<void> {
  const result = await withTenant(tenantId, (tx) => setAiIntake(tx, { ...OWNER, enabled }));
  if (!result.ok) throw new Error(`Vorführung: KI-Schalter scheiterte (${result.error})`);
}

// Die zweite Nummer über den echten Befehl; dabei entsteht das Ereignis `tenant.transfer_phone_changed`.
async function changeSecondNumber(tenantId: string, transferPhone: string): Promise<void> {
  const result = await withTenant(tenantId, (tx) =>
    setTenantTransferPhone(tx, { ...OWNER, transfer_phone: transferPhone }),
  );
  if (!result.ok) throw new Error(`Vorführung: zweite Nummer scheiterte (${result.error})`);
}

async function newRestaurant(
  migrator: Migrator,
  name: string,
  orderTemplate: number,
): Promise<{ tenantId: string; agents: Agents; tablet: string }> {
  const tenantId = (await seedTenant(migrator, { name })).id;
  const tablet = await seedIntakeTablet(migrator, tenantId, T0);
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  const order = (
    await seedVoiceAgent(migrator, tenantId, {
      publishedVersion: ORDER_VERSION,
      publishedTemplateVersion: orderTemplate,
    })
  ).providerAgentId;
  const fallback = (
    await seedVoiceAgent(migrator, tenantId, {
      role: 'fallback',
      publishedVersion: FALLBACK_VERSION,
    })
  ).providerAgentId;
  return { tenantId, agents: { order, fallback }, tablet };
}

// Ein Restaurant mit Karte, dessen zweite Nummer ohne Ereignis gesetzt ist — damit in Schritt 9 erst die Änderung durch
// den Inhaber den Notfall-Takt auslöst.
async function newManagedRestaurant(
  migrator: Migrator,
  name: string,
  initialNumber: string,
): Promise<string> {
  const t = (await seedTenant(migrator, { name })).id;
  const menu = await seedMenu(migrator, t);
  const category = await seedCategory(migrator, t, menu, { name: 'Pizza (erfunden)' });
  const item = await seedItem(migrator, t, category, {
    name: 'Pizza Probe (erfunden)',
    sortOrder: 0,
  });
  await seedVariant(migrator, t, item, { name: 'klein', priceCents: 750 });
  await runAsTenant(migrator, t, async () => {
    await migrator.query('update tenants set transfer_phone = $1 where id = $2', [
      initialNumber,
      t,
    ]);
  });
  return t;
}

async function lastTransferEventAt(migrator: Migrator, tenantId: string): Promise<Date> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ occurred_at: Date }>(
      `select occurred_at from order_events
        where tenant_id = $1 and type = 'tenant.transfer_phone_changed'
        order by occurred_at desc, id desc limit 1`,
      [tenantId],
    );
    const at = res.rows[0]?.occurred_at;
    if (!(at instanceof Date)) throw new Error('Vorführung: kein Nummern-Ereignis');
    return at;
  });
}

function fallbackSpecOf(name: string): FallbackAgentSpec {
  return fallbackAgentSpecOf({
    restaurantName: name,
    privacyNotice: false,
    transferNumber: ZWEITE_NUMMER,
    templateVersion: RETELL_FALLBACK_TEMPLATE_VERSION,
    serverBaseUrl: SERVER,
  });
}

function greetingTextOf(setup: RetellSharedSetup): string {
  const start = setup.flow.nodes.find((node) => node.id === setup.flow.start_node_id);
  return start?.instruction?.type === 'static_text' ? start.instruction.text : '(fehlt)';
}

function transferNumberOf(setup: RetellSharedSetup): string {
  const node = setup.flow.nodes.find((n) => n.type === 'transfer_call');
  return node?.transfer_destination?.type === 'predefined'
    ? node.transfer_destination.number
    : '(kein Durchstell-Knoten)';
}

let callSeq = 0;
const nextCall = (): string => `call_demo_${(callSeq += 1).toString().padStart(4, '0')}`;

export async function demoVoiceInbound(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    54,
    'Telefon-KI: Entscheidung vor dem Abheben',
    'Noch bevor eine Telefon-KI abhebt, fragt Retell flovu: „Wer nimmt diesen Anruf?“ flovu entscheidet in fester Reihenfolge — gesperrt, KI aus, geschlossen, Tablet nicht erreichbar, zu viele Anrufe gleichzeitig; sonst der Bestell-Agent. Bei KI aus, geschlossen oder stummem Tablet stellt der Notfall-Agent an die zweite Nummer durch. flovu nennt dabei immer die veröffentlichte Fassung. Vom Anrufer geht nichts weiter, auch nicht, ob er eine Nummer übermittelt.',
  );
  ui.print(
    '\n   Hinweis: KI-Schalter, zweite Nummer, Öffnungszeit und das letzte Lebenszeichen des Annahme-Tablets liest flovu aus der Datenbank; von Hand gestellt ist nur, wann sich das Tablet zuletzt gemeldet hat.',
  );

  const tally = makeTally(ui);
  const collected: Collected = { logs: [], reports: [], pauses: [] };
  // Was der Notfall-Takt in Schritt 9 meldet, wird für die Schlussprüfung mitgesammelt.
  const timerSummaries: TimerPassSummary[] = [];

  const nameA = 'Test-Pizzeria Abheben A (erfunden)';
  // Bei A ist die heutige Vorlage live, bei B noch die letzte, die nicht selbst durchstellt.
  const a = await newRestaurant(migrator, nameA, RETELL_TEMPLATE_VERSION);
  const b = await newRestaurant(migrator, 'Test-Imbiss Abheben B (erfunden)', 12);
  for (const { tenantId } of [a, b]) {
    await changeSecondNumber(tenantId, ZWEITE_NUMMER);
    await switchAi(tenantId, true);
  }

  // 1) Notfall-Agent: S16 wörtlich mit Namen, Durchstell-Knoten, Prüfliste grün, dann Kontaktgedächtnis.
  ui.print(
    '\n   1. Der Notfall-Agent von A: trägt S16 wörtlich mit Namen und stellt an die zweite Nummer durch.',
  );
  const spec = fallbackSpecOf(nameA);
  const setup = buildFallbackSetup(spec);
  const greeting = greetingTextOf(setup);
  ui.print(`      KI-Ansage S16: „${greeting}“`);
  tally.note(
    'S16 wörtlich mit Restaurantnamen',
    'ja',
    greeting.startsWith(RETELL_FALLBACK_GREETING_PREFIX) &&
      greeting.includes(nameA) &&
      greeting.endsWith(RETELL_FALLBACK_GREETING_SUFFIX) &&
      !greeting.includes('{{')
      ? 'ja'
      : 'nein',
  );
  tally.note('Durchstell-Knoten an die zweite Nummer', ZWEITE_NUMMER, transferNumberOf(setup));
  tally.note(
    'Prüfliste des Notfall-Agenten grün',
    '(keine Verletzung)',
    checkFallbackSetup(setup, { restaurantName: nameA, transferNumber: ZWEITE_NUMMER }).join(
      ', ',
    ) || '(keine Verletzung)',
  );
  // Kontaktgedächtnis einschalten: Die Prüfliste muss genau das bemängeln.
  const withMemory: RetellSharedSetup = {
    ...setup,
    agent: { ...setup.agent, contact_memory_config: { enable_read: true, enable_update: false } },
  };
  tally.note(
    'Kontaktgedächtnis an → Prüfliste meldet',
    'contact_memory',
    checkFallbackSetup(withMemory, { restaurantName: nameA, transferNumber: ZWEITE_NUMMER }).join(
      ', ',
    ) || '(keine Verletzung)',
  );

  // Eine App bei 11:00 (geöffnet) für die Schritte 2, 4, 6, 7, 8.
  const openApp = buildDemoApp(T0, collected);
  const ts = T0.getTime();
  try {
    // 2) KI an, geöffnet, Tablet erreichbar → Bestell-Agent, in der veröffentlichten Version; Rufnummer bekannt/nicht.
    ui.print('\n   2. KI an, geöffnet, Tablet erreichbar → der Bestell-Agent nimmt an.');
    const c2 = nextCall();
    const r2 = await signedPost(openApp, INBOUND_URL, inboundBody(c2, a.agents.order, BEKANNT), ts);
    tally.note('Übermittelte Nummer → Bestell-Agent', 'Bestell-Agent', routeLabel(r2, a.agents));
    tally.note('Genannte Fassung', String(ORDER_VERSION), acceptedVersionOf(r2));
    tally.note('Mitgeschickte Angaben (Namen)', 'quote_id, transfer_number', variablesOf(r2));
    tally.note(
      'Die Rufnummer selbst steht nicht in der Antwort',
      'ja',
      phoneSpellings(BEKANNT).some((s) => r2.payload.includes(s)) ? 'nein' : 'ja',
    );
    const c2b = nextCall();
    const r2b = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(c2b, a.agents.order, VERBORGEN),
      ts,
    );
    tally.note('Unterdrückte Nummer → Bestell-Agent', 'Bestell-Agent', routeLabel(r2b, a.agents));
    const r2old = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), b.agents.order, BEKANNT),
      ts,
    );
    tally.note('Ältere Vorlage live → Bestell-Agent', 'Bestell-Agent', routeLabel(r2old, b.agents));
    tally.note('Dort bleibt die zweite Nummer beim Server', 'quote_id', variablesOf(r2old));

    // 3) KI aus → Notfall; geschlossen → Notfall; Tablet stumm → Notfall.
    ui.print('\n   3. Jede Störung stellt über den Notfall-Agenten durch:');
    await switchAi(a.tenantId, false);
    const r3a = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), a.agents.order, BEKANNT),
      ts,
    );
    tally.note('KI ausgeschaltet → Notfall-Agent', 'Notfall-Agent', routeLabel(r3a, a.agents));
    tally.note('Genannte Fassung', String(FALLBACK_VERSION), acceptedVersionOf(r3a));
    await switchAi(a.tenantId, true);

    // Das Tablet: 1:59 Minuten still, 2:00 Minuten still (zwei Anrufe), wieder da.
    const tabletSeen = (secondsAgo: number): Promise<void> =>
      setLastSeenAt(migrator, a.tenantId, a.tablet, new Date(ts - secondsAgo * 1000));
    const ring = async (): Promise<string> => {
      const body = inboundBody(nextCall(), a.agents.order, BEKANNT);
      const label = routeLabel(await signedPost(openApp, INBOUND_URL, body, ts), a.agents);
      await Promise.all(collected.pauses);
      return label;
    };
    await tabletSeen(119);
    tally.note('Tablet 1:59 Minuten still → Bestell-Agent', 'Bestell-Agent', await ring());
    await tabletSeen(120);
    tally.note('Tablet 2:00 Minuten still → Notfall-Agent', 'Notfall-Agent', await ring());
    tally.note('Zweiter Anruf in derselben Stille', 'Notfall-Agent', await ring());
    tally.note('Eintrag im Protokoll', '1', String(await pauseCountOf(migrator, a.tenantId)));
    await tabletSeen(0);
    tally.note('Tablet meldet sich wieder → Bestell-Agent', 'Bestell-Agent', await ring());

    // Geschlossen braucht eine eigene App mit einer Uhr nach Feierabend.
    const closedApp = buildDemoApp(AFTER_CLOSING, collected);
    try {
      const r3b = await signedPost(
        closedApp,
        INBOUND_URL,
        inboundBody(nextCall(), a.agents.order, BEKANNT),
        AFTER_CLOSING.getTime(),
      );
      tally.note(
        'Außerhalb der Öffnungszeit → Notfall-Agent',
        'Notfall-Agent',
        routeLabel(r3b, a.agents),
      );
    } finally {
      await closedApp.close();
    }

    // 4) Derselbe Anruf noch einmal → dieselbe Antwort (je Anruf-ID einmal entschieden).
    ui.print('\n   4. Derselbe Anruf noch einmal → dieselbe Antwort.');
    const c4 = nextCall();
    const r4a = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(c4, a.agents.order, BEKANNT),
      ts,
    );
    const r4b = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(c4, a.agents.order, BEKANNT),
      ts,
    );
    tally.note('Zweite Antwort gleich der ersten', r4a.payload, r4b.payload);

    // 5) Fünf gleichzeitige Anrufe → Bestell-Agent, der sechste → Notfall; endet einer, geht der nächste wieder durch.
    ui.print('\n   5. Fünf gleichzeitige Anrufe → Bestell-Agent, der sechste → Notfall-Agent.');
    const floodApp = buildDemoApp(T0, collected);
    try {
      const fiveIds = Array.from({ length: 5 }, () => nextCall());
      const five = await Promise.all(
        fiveIds.map((id) =>
          signedPost(floodApp, INBOUND_URL, inboundBody(id, a.agents.order, BEKANNT), ts),
        ),
      );
      const allOrder = five.every((res) => routeLabel(res, a.agents) === 'Bestell-Agent');
      tally.note(
        'Alle fünf → Bestell-Agent',
        'Bestell-Agent (5×)',
        allOrder ? 'Bestell-Agent (5×)' : 'abweichend',
      );
      const sixth = await signedPost(
        floodApp,
        INBOUND_URL,
        inboundBody(nextCall(), a.agents.order, BEKANNT),
        ts,
      );
      tally.note('Sechster Anruf → Notfall-Agent', 'Notfall-Agent', routeLabel(sixth, a.agents));
      // Ein Anruf endet → ein Platz wird frei → der nächste geht wieder durch.
      await signedPost(floodApp, EVENTS_URL, endedBody(fiveIds[0] ?? '', a.agents.order, ts), ts);
      const seventh = await signedPost(
        floodApp,
        INBOUND_URL,
        inboundBody(nextCall(), a.agents.order, BEKANNT),
        ts,
      );
      tally.note(
        'Nach einem Ende → wieder Bestell-Agent',
        'Bestell-Agent',
        routeLabel(seventh, a.agents),
      );
    } finally {
      await floodApp.close();
    }

    // 6) Unbekannter Agent → leer (der Notfall-Agent an der Nummer übernimmt); falsche Signatur → 401.
    ui.print('\n   6. Unbekannter Agent → leere Antwort; falsche Signatur → 401.');
    const r6 = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), 'agent_nie_angelegt_00', BEKANNT),
      ts,
    );
    tally.note('Unbekannter Agent → leere Antwort', 'leer', routeLabel(r6, a.agents));
    const r6b = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), a.agents.order, BEKANNT),
      ts,
      KEY_FALSCH,
    );
    tally.note('Falsche Signatur → HTTP 401', '401', String(r6b.statusCode));

    // 7) Notfall-Agent hebt ohne Serverwahl ab (call_ended) → genau eine Meldung; Serverwahl → keine Meldung.
    ui.print(
      '\n   7. Nimmt der Notfall-Agent ohne Wahl durch den Server ab, meldet der Server das genau einmal.',
    );
    await signedPost(openApp, EVENTS_URL, endedBody(nextCall(), a.agents.fallback, ts), ts);
    const fallbackReports = collected.reports.filter(
      (r) =>
        typeof r === 'object' &&
        r !== null &&
        Reflect.get(r, 'kind') === 'server.voice_webhook_fallback',
    );
    tally.note('Genau eine Meldung voice_webhook_fallback', '1', String(fallbackReports.length));
    // Hat der Server den Notfall-Agenten selbst gewählt, kommt für dessen Ende keine zusätzliche Meldung.
    const c7 = nextCall();
    await switchAi(a.tenantId, false);
    await signedPost(openApp, INBOUND_URL, inboundBody(c7, a.agents.order, BEKANNT), ts);
    await switchAi(a.tenantId, true);
    await signedPost(openApp, EVENTS_URL, endedBody(c7, a.agents.fallback, ts), ts);
    const fallbackReportsAfter = collected.reports.filter(
      (r) =>
        typeof r === 'object' &&
        r !== null &&
        Reflect.get(r, 'kind') === 'server.voice_webhook_fallback',
    );
    tally.note(
      'Vom Server gewählter Notfall-Agent → keine zusätzliche Meldung',
      String(fallbackReports.length),
      String(fallbackReportsAfter.length),
    );

    // 8) Funktionsaufruf mit der ID des Notfall-Agenten → abgelehnt, keine Bestellung.
    ui.print(
      '\n   8. Ein Funktionsaufruf mit der ID des Notfall-Agenten wird abgelehnt, es entsteht keine Bestellung.',
    );
    const c8 = nextCall();
    const f8a = await signedPost(
      openApp,
      FUNCTIONS_URL,
      functionBody('get_opening_state', {}, a.agents.fallback, c8),
      ts,
    );
    const handedOver =
      f8a.statusCode === 200 &&
      (() => {
        try {
          const j: unknown = JSON.parse(f8a.payload);
          return (
            typeof j === 'object' && j !== null && Reflect.get(j, 'next_step') === 'hand_to_human'
          );
        } catch {
          return false;
        }
      })();
    tally.note(
      'Prüf-Funktion mit Notfall-ID → an einen Menschen übergeben',
      'ja',
      handedOver ? 'ja' : 'nein',
    );
    const f8b = await signedPost(
      openApp,
      FUNCTIONS_URL,
      functionBody('create_order', { quote_id: randomUUID() }, a.agents.fallback, c8),
      ts,
    );
    tally.note(
      'create_order mit Notfall-ID → HTTP 503 (Wiederholung)',
      '503',
      String(f8b.statusCode),
    );
    tally.note(
      'Keine Bestellung bei A angelegt',
      '0',
      String(await orderCountOf(migrator, a.tenantId)),
    );
  } finally {
    await openApp.close();
  }

  // 9) Inhaber ändert die zweite Nummer → der Verteiler markiert, nach der Ruhezeit schreibt der Notfall-Takt den neuen
  //    Entwurf, veröffentlicht nicht und meldet fallback_publish_pending; der Bestell-Agent bekommt keinen Aufruf.
  ui.print(
    '\n   9. Der Inhaber ändert die zweite Nummer → der Notfall-Takt schreibt den neuen Entwurf, geht aber nie von selbst live.',
  );
  const orderAdmin = createFakeAgentAdmin();
  const fallbackAdmin = createFakeFallbackAgentAdmin();
  let timerClock = T0;
  const timerDeps: VoiceAgentSyncDeps = {
    admin: orderAdmin,
    serverBaseUrl: SERVER,
    autoPublish: 'data_only',
    now: () => timerClock,
    newLeaseToken: () => randomUUID(),
    fallback: { admin: fallbackAdmin, readTransferNumber: (tx) => readTenantTransferPhone(tx) },
  };
  const c = await newManagedRestaurant(
    migrator,
    'Test-Pizzeria Zweitnummer C (erfunden)',
    NUMMER_C_ALT,
  );
  const createdC = await createVoiceAgent(timerDeps, c);
  if (!createdC.ok || createdC.fallback === undefined) {
    throw new Error('Vorführung: Anlegen beider Agenten von C scheiterte');
  }
  const fallbackAgentIdC = createdC.fallback.provider_agent_id;
  const publishedC = await publishVoiceAgent(timerDeps, c);
  if (!publishedC.ok)
    throw new Error(`Vorführung: Veröffentlichen von C scheiterte (${publishedC.error})`);

  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      sync: {
        deps: timerDeps,
        listDueTenants: async (now, role, templateVersion, limit) =>
          (await listTenantsWithDueVoiceSync(now, role, templateVersion, 100_000))
            .filter((t) => t === c)
            .slice(0, limit),
      },
    });
  });

  const orderCallsBefore = orderAdmin.calls.length;
  const fallbackCallsBefore = fallbackAdmin.calls.length;

  await changeSecondNumber(c, NUMMER_C_NEU);
  const occurred = await lastTransferEventAt(migrator, c);
  const dispatched = await runDispatchPass(registry, {
    now: () => new Date(),
    listTenants: () => Promise.resolve([c]),
  });
  tally.note(
    'Der Verteiler markiert den Notfall-Stand',
    'ja',
    dispatched.dispatched >= 1 ? 'ja' : 'nein',
  );

  timerClock = new Date(occurred.getTime() + minutes(1));
  const early = await runTimerPass(registry, {
    now: () => timerClock,
    names: [ORDER_TIMER, FALLBACK_TIMER],
  });
  timerSummaries.push(early);
  const fallbackAfterEarly = fallbackAdmin.calls.length;
  tally.note(
    'Vor der Ruhezeit schreibt der Notfall-Takt nichts',
    'ja',
    fallbackAfterEarly === fallbackCallsBefore ? 'ja' : 'nein',
  );

  timerClock = new Date(occurred.getTime() + minutes(2) + 1_000);
  const written = await runTimerPass(registry, {
    now: () => timerClock,
    names: [ORDER_TIMER, FALLBACK_TIMER],
  });
  timerSummaries.push(written);

  const fallbackMethods = fallbackAdmin.calls.slice(fallbackCallsBefore).map((x) => x.method);
  tally.note(
    'Nach der Ruhezeit schreibt der Notfall-Takt den neuen Entwurf und liest zurück',
    'writeDraft, readBack',
    fallbackMethods.join(', ') || '(nichts)',
  );
  tally.note(
    'Der neue Entwurf trägt die geänderte zweite Nummer',
    NUMMER_C_NEU,
    String(fallbackAdmin.calls[fallbackCallsBefore]?.spec?.transfer_number ?? '(fehlt)'),
  );
  tally.note(
    'Der Notfall-Takt meldet fallback_publish_pending',
    'fallback_publish_pending',
    written.notices.map((n) => n.code).join(', ') || '(keine)',
  );
  tally.note(
    'Nicht veröffentlicht: die Live-Version bleibt Version 0',
    '0',
    (fallbackAdmin.agent(fallbackAgentIdC)?.publishedVersions ?? []).join(', '),
  );
  tally.note(
    'Der Bestell-Agent bekommt keinen Aufruf',
    '(keiner)',
    orderAdmin.calls
      .slice(orderCallsBefore)
      .map((x) => x.method)
      .join(', ') || '(keiner)',
  );

  // 10) Keine Rufnummer in Log, Meldungen oder Datenbank — weder die des Anrufers noch die alte oder neue zweite Nummer.
  ui.print(
    '\n   10. Zum Schluss: keine Rufnummer in Log, Meldungen oder Datenbank — auch nicht die alte oder neue zweite Nummer.',
  );
  const haystack = [
    collected.logs.join('\n'),
    JSON.stringify(collected.reports),
    JSON.stringify(timerSummaries),
    JSON.stringify(await voiceCallsText(migrator, [a.tenantId, b.tenantId, c])),
  ].join('\n');
  const suspects = [BEKANNT, ZWEITE_NUMMER, NUMMER_C_ALT, NUMMER_C_NEU];
  const leaked = suspects
    .flatMap((phone) => phoneSpellings(phone))
    .filter((s) => haystack.includes(s));
  tally.note(
    'Keine Schreibweise einer Rufnummer in Log, Meldungen und Datenbank',
    '(keine)',
    leaked.join(', ') || '(keine)',
  );

  // Zusammenfassung und Exit-Code.
  const passed = tally.passed();
  const total = tally.total();
  ui.print(`\n   ${'-'.repeat(60)}\n   Ergebnis: ${passed} von ${total} Punkten wie erwartet.`);
  if (passed !== total) {
    throw new Error(
      `Vorführung Eingang vor dem Abheben: ${passed} von ${total} Punkten wie erwartet`,
    );
  }
}

// Die Anrufe der genannten Restaurants als Text, nur zum Durchsuchen nach Rufnummern. Liest im `withTenant`-Kontext und
// gibt keine IDs nach außen.
async function voiceCallsText(migrator: Migrator, tenantIds: readonly string[]): Promise<string> {
  const parts: string[] = [];
  for (const tenantId of tenantIds) {
    const text = await runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query('select to_jsonb(voice_calls) as row from voice_calls');
      return res.rows.map((r) => JSON.stringify((r as { row: unknown }).row)).join('\n');
    });
    parts.push(text);
  }
  return parts.join('\n');
}
