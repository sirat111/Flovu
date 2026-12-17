import { randomUUID } from 'node:crypto';
import { runAsTenant, seedOpeningHours, seedTenant, seedVoiceAgent } from '@fluvo/db/testing';
import {
  buildFallbackSetup,
  checkFallbackSetup,
  fallbackAgentSpecOf,
  RETELL_FALLBACK_TEMPLATE_VERSION,
} from '@fluvo/module-voice';
import {
  RETELL_FALLBACK_GREETING_PREFIX,
  RETELL_FALLBACK_GREETING_SUFFIX,
  type FallbackAgentSpec,
  type RetellSetup,
} from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { VoiceInboundOptions } from '../src/routes/voice-retell-inbound.js';
import { buildApp } from '../src/app.js';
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
// nie in Antwort, Datenbank oder Log, nur „bekannt ja/nein“. Die Nähte zu KI-Schalter, zweiter Nummer und Tablet werden
// hier gestellt (V6 bindet sie echt an). Alles erfunden; Nummern aus `+49 30 23125 0xx`, der Server unter
// `.invalid`.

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

// Eine erfundene Rufnummer für den übermittelten Anrufer; eine unterdrückte Nummer meldet Retell als „anonymous“ (kein
// Wert, nur „nein“). ZWEITE_NUMMER ist die zweite Nummer des Restaurants für das Durchstellen.
const BEKANNT = '+493023125042';
const VERBORGEN = 'anonymous';
const ZWEITE_NUMMER = '+493023125077';

const PAYMENT_TEXT = 'Bezahlt wird bar beim Fahrer.';
const ORDER_TYPES = 'pickup,delivery';
const EMPTY = '{"call_inbound":{}}';

// Der Zustand der Nähte eines Restaurants: KI-Schalter, Tablet, zweite Nummer. In der Vorführung gestellt und von Hand
// umgelegt; V6 liest diese Werte später aus dem Kern.
interface ShopState {
  aiActive: boolean;
  deviceReachable: boolean;
  transferPhone: string | null;
}

function portsFor(state: ShopState): VoiceInboundOptions {
  return {
    isAiIntakeActive: async () => state.aiActive,
    readTransferPhone: async () => state.transferPhone,
    isIntakeDeviceReachable: async () => state.deviceReachable,
    readCallDetails: async () => ({ payment_text: PAYMENT_TEXT, order_types_now: ORDER_TYPES }),
  };
}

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
}

function buildDemoApp(at: Date, state: ShopState, collected: Collected): FastifyInstance {
  return buildApp({
    deps: clockAt(at),
    // `inject` schickt von Loopback; nur diese Quelle steht in der Liste der Absender.
    voice: {
      retellApiKeys: [KEY],
      retellSourceIps: ['127.0.0.1'],
      inbound: portsFor(state),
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

function callerKnownOf(res: LightMyRequestResponse): string {
  try {
    const parsed: unknown = JSON.parse(res.payload);
    const inner =
      typeof parsed === 'object' && parsed !== null
        ? Reflect.get(parsed, 'call_inbound')
        : undefined;
    const vars =
      typeof inner === 'object' && inner !== null
        ? Reflect.get(inner, 'dynamic_variables')
        : undefined;
    const value =
      typeof vars === 'object' && vars !== null
        ? Reflect.get(vars, 'caller_number_known')
        : undefined;
    return typeof value === 'string' ? value : '(fehlt)';
  } catch {
    return '(unlesbar)';
  }
}

async function orderCountOf(migrator: Migrator, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query('select count(*)::int as n from orders');
    return Number((res.rows[0] as { n: number } | undefined)?.n ?? -1);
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

async function newRestaurant(
  migrator: Migrator,
  name: string,
): Promise<{ tenantId: string; agents: Agents }> {
  const tenantId = (await seedTenant(migrator, { name })).id;
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '10:00', closeTime: '22:00' });
  }
  const order = (await seedVoiceAgent(migrator, tenantId)).providerAgentId;
  const fallback = (await seedVoiceAgent(migrator, tenantId, { role: 'fallback' })).providerAgentId;
  return { tenantId, agents: { order, fallback } };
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

function greetingTextOf(setup: RetellSetup): string {
  const start = setup.flow.nodes.find((node) => node.id === setup.flow.start_node_id);
  return start?.instruction?.type === 'static_text' ? start.instruction.text : '(fehlt)';
}

function transferNumberOf(setup: RetellSetup): string {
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
    'Noch bevor eine Telefon-KI abhebt, fragt Retell flovu: „Wer nimmt diesen Anruf?“ flovu entscheidet in fester Reihenfolge — gesperrt, KI aus, geschlossen, Tablet nicht erreichbar, zu viele Anrufe gleichzeitig; sonst der Bestell-Agent. Bei KI aus, geschlossen oder stummem Tablet stellt der Notfall-Agent an die zweite Nummer durch. Die Rufnummer des Anrufers geht nie weiter, nur „bekannt ja/nein“.',
  );
  ui.print(
    '\n   Hinweis: KI-Schalter und Tablet-Zustand hier simuliert; echte Anbindung kommt mit V6.',
  );

  const tally = makeTally(ui);
  const collected: Collected = { logs: [], reports: [] };

  const nameA = 'Test-Pizzeria Abheben A (erfunden)';
  const a = await newRestaurant(migrator, nameA);
  const b = await newRestaurant(migrator, 'Test-Imbiss Abheben B (erfunden)');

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
    checkFallbackSetup(setup, { transferNumber: ZWEITE_NUMMER }).join(', ') || '(keine Verletzung)',
  );
  // Kontaktgedächtnis einschalten: Die Prüfliste muss genau das bemängeln.
  const withMemory: RetellSetup = {
    ...setup,
    agent: { ...setup.agent, contact_memory_config: { enable_read: true, enable_update: false } },
  };
  tally.note(
    'Kontaktgedächtnis an → Prüfliste meldet',
    'contact_memory',
    checkFallbackSetup(withMemory, { transferNumber: ZWEITE_NUMMER }).join(', ') ||
      '(keine Verletzung)',
  );

  // Eine App bei 11:00 (geöffnet) für die Schritte 2, 4, 6, 7, 8.
  const stateA: ShopState = { aiActive: true, deviceReachable: true, transferPhone: ZWEITE_NUMMER };
  const openApp = buildDemoApp(T0, stateA, collected);
  const ts = T0.getTime();
  try {
    // 2) KI an, geöffnet, Tablet erreichbar → Bestell-Agent, mit Variablen; Rufnummer bekannt/nicht.
    ui.print('\n   2. KI an, geöffnet, Tablet erreichbar → der Bestell-Agent nimmt an.');
    const c2 = nextCall();
    const r2 = await signedPost(openApp, INBOUND_URL, inboundBody(c2, a.agents.order, BEKANNT), ts);
    tally.note('Übermittelte Nummer → Bestell-Agent', 'Bestell-Agent', routeLabel(r2, a.agents));
    tally.note('Variable caller_number_known bei bekannter Nummer', 'ja', callerKnownOf(r2));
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
    tally.note('Variable caller_number_known bei verborgener Nummer', 'nein', callerKnownOf(r2b));

    // 3) KI aus → Notfall; geschlossen → Notfall; Tablet stumm → Notfall.
    ui.print('\n   3. Jede Störung stellt über den Notfall-Agenten durch:');
    stateA.aiActive = false;
    const r3a = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), a.agents.order, BEKANNT),
      ts,
    );
    tally.note('KI ausgeschaltet → Notfall-Agent', 'Notfall-Agent', routeLabel(r3a, a.agents));
    stateA.aiActive = true;

    stateA.deviceReachable = false;
    const r3c = await signedPost(
      openApp,
      INBOUND_URL,
      inboundBody(nextCall(), a.agents.order, BEKANNT),
      ts,
    );
    tally.note(
      'Tablet nicht erreichbar → Notfall-Agent',
      'Notfall-Agent',
      routeLabel(r3c, a.agents),
    );
    stateA.deviceReachable = true;

    // Geschlossen braucht eine eigene App mit einer Uhr nach Feierabend.
    const closedApp = buildDemoApp(AFTER_CLOSING, stateA, collected);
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
    const floodApp = buildDemoApp(T0, stateA, collected);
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
    stateA.aiActive = false;
    await signedPost(openApp, INBOUND_URL, inboundBody(c7, a.agents.order, BEKANNT), ts);
    stateA.aiActive = true;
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

    // 9) Keine Rufnummer in Log oder Datenbank.
    ui.print('\n   9. Zum Schluss: keine Rufnummer in Log oder Datenbank.');
    const haystack = [
      collected.logs.join('\n'),
      JSON.stringify(collected.reports),
      JSON.stringify(await voiceCallsText(migrator, [a.tenantId, b.tenantId])),
    ].join('\n');
    const leaked = phoneSpellings(BEKANNT).filter((s) => haystack.includes(s));
    tally.note(
      'Keine Schreibweise einer Rufnummer in Log, Meldungen und Datenbank',
      '(keine)',
      leaked.join(', ') || '(keine)',
    );
  } finally {
    await openApp.close();
  }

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
