import {
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  voiceCallsAsText,
  voiceCallsOf,
} from '@fluvo/db/testing';
import { OrderCheckAnswerSchema, type OrderCheckAnswer } from '@fluvo/schemas';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { registerVoiceAgentForTenant } from '../ops/register-voice-agent-write.js';
import { revokeVoiceAgentForTenant } from '../ops/revoke-voice-agent-write.js';
import { buildApp } from '../src/app.js';
import { clockAt, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Anrufmanager KI: Retell-Eingang“ der Vorfuehrung, ohne Retell-Konto: Die Vorfuehrung erzeugt einen
// zufaelligen Testschluessel, legt zwei erfundene Restaurants mit je einem Agenten an (ueber den Schreibweg von
// `pnpm voice:register-agent`) und schickt selbst signierte Anfragen an die beiden Eingaenge. Signiert wird nach der
// Retell-Doku mit `node:crypto`, nicht mit dem Code unter Vorfuehrung. Zum Schluss wird das Log nach der Testnummer
// und dem Transkript-Marker durchsucht. Alles erfunden; die Ausgabe nennt weder IDs noch Rufnummer noch Schluessel.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const SKEW_MS = 300_000;
const EVENTS_URL = '/api/voice/retell/events';
const FUNCTIONS_URL = '/api/voice/retell/functions';

// Testnummer aus dem Bereich +49 30 23125 … und ein Marker, der nur im Transkript steht.
const TEST_PHONE = '+493023125088';
const TEST_PHONE_SPELLINGS = [TEST_PHONE, '493023125088', '03023125088', '3125088', '23125 08'];
const TRANSCRIPT_MARKER = 'DEMO-TRANSKRIPT-R4K9';

const ITEM_NAME = 'Pizza Retell (erfunden)';
const ITEM_PRICE = 1090;
const CALL_SECONDS = 312;

type App = ReturnType<typeof buildApp>;

function signature(raw: string, key: string, timestampMs: number): string {
  const digest = createHmac('sha256', key)
    .update(Buffer.from(raw, 'utf8'))
    .update(Buffer.from(String(timestampMs), 'utf8'))
    .digest('hex');
  return `v=${timestampMs},d=${digest}`;
}

function post(app: App, url: string, raw: string, signed: string) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'x-retell-signature': signed },
    payload: raw,
  });
}

// Ein Anruf, wie Retell ihn mitschickt: mit Nummern, Transkript und Metadaten, die nie durchkommen duerfen.
function retellCall(callId: string, agentId: string, extra: Record<string, unknown> = {}) {
  return {
    call_id: callId,
    agent_id: agentId,
    call_type: 'phone_call',
    from_number: TEST_PHONE,
    start_timestamp: NOW.getTime() - CALL_SECONDS * 1_000,
    transcript: `Anrufer: ${TRANSCRIPT_MARKER}, meine Nummer ist ${TEST_PHONE}`,
    transcript_object: [{ role: 'user', content: TRANSCRIPT_MARKER }],
    metadata: { marker: TRANSCRIPT_MARKER },
    retell_llm_dynamic_variables: { user_number: TEST_PHONE },
    ...extra,
  };
}

function demoId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

function menuItemResult(answer: OrderCheckAnswer) {
  return answer.ok && answer.tool === 'check_menu_item' ? answer.result : undefined;
}

// Die Dauer der Pruefung aus der Logzeile des Servers zu diesem Anruf.
function checkMs(lines: readonly string[], callId: string): number | undefined {
  for (const line of lines) {
    const entry: unknown = JSON.parse(line);
    if (typeof entry !== 'object' || entry === null) continue;
    const event: unknown = Reflect.get(entry, 'event');
    const call: unknown = Reflect.get(entry, 'call_id');
    const ms: unknown = Reflect.get(entry, 'ms');
    const isCheck = event === 'voice.check' || event === 'voice.check_slow';
    if (isCheck && call === callId && typeof ms === 'number') return ms;
  }
  return undefined;
}

export async function demoVoiceRetell(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    49,
    'Anrufmanager KI: der Eingang von Retell',
    'Retell meldet Anrufe und fragt während des Gesprächs bei flovu nach. flovu nimmt nur Anfragen mit gültiger Unterschrift an, ordnet jeden Anruf über den Agenten genau einem Restaurant zu und zählt dasselbe Ereignis nur einmal. Rufnummer und Gesprächstext, die Retell mitschickt, laufen nur durch: Sie landen weder im Protokoll noch in der Datenbank.',
  );

  const key = `key_demo_${randomBytes(24).toString('hex')}`;
  const foreignKey = `key_demo_${randomBytes(24).toString('hex')}`;
  const shopA = await seedTenant(migrator, { name: 'Pizzeria Retell A (erfunden)' });
  const shopB = await seedTenant(migrator, { name: 'Pizzeria Retell B (erfunden)' });
  const tree = await seedMenuTree(migrator, shopA.id);
  const item = await seedOrderableItem(migrator, shopA.id, tree.categoryId, {
    name: ITEM_NAME,
    priceCents: ITEM_PRICE,
  });
  const agentA = demoId('agent_demo');
  const agentB = demoId('agent_demo');
  const registeredA = await registerVoiceAgentForTenant(shopA.id, agentA);
  const registeredB = await registerVoiceAgentForTenant(shopB.id, agentB);
  ui.check(
    registeredA.ok && registeredB.ok,
    'Je ein Agent für Pizzeria Retell A und B eingetragen, über den Weg von pnpm voice:register-agent',
  );
  ui.print(
    `\n   Pizzeria Retell A (erfunden) führt „${ITEM_NAME}“ für 10,90 €; B hat keine Karte. Testschlüssel zufällig erzeugt.\n`,
  );

  const lines: string[] = [];
  const app = buildApp({
    deps: clockAt(NOW),
    // `inject` schickt von Loopback; nur diese Quelle steht in der Liste der Absender.
    voice: { retellApiKeys: [key], retellSourceIps: ['127.0.0.1'] },
    log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
  });
  const ts = NOW.getTime();
  try {
    const askCallId = demoId('call_demo');
    const ask = JSON.stringify({
      name: 'check_menu_item',
      args: { query: ITEM_NAME },
      call: retellCall(askCallId, agentA),
    });
    const asked = await ui.expectStatus(
      'Funktionsaufruf check_menu_item mit gültiger Unterschrift',
      200,
      () => post(app, FUNCTIONS_URL, ask, signature(ask, key, ts)),
    );
    const answer = OrderCheckAnswerSchema.parse(asked.json());
    const found = menuItemResult(answer);
    ui.check(
      found?.outcome === 'found' &&
        found.item_id === item.itemId &&
        found.price_cents === ITEM_PRICE,
      `check_menu_item → „${answer.say}“ → ${checkMs(lines, askCallId) ?? '?'} ms`,
    );

    await ui.expectStatus('Derselbe Aufruf, unterschrieben mit einem fremden Schlüssel', 401, () =>
      post(app, FUNCTIONS_URL, ask, signature(ask, foreignKey, ts)),
    );
    await ui.expectStatus(
      'Derselbe Aufruf mit einer Unterschrift von vor 5 Minuten und 1 ms',
      401,
      () => post(app, FUNCTIONS_URL, ask, signature(ask, key, ts - SKEW_MS - 1)),
    );

    const askB = JSON.stringify({
      name: 'check_menu_item',
      args: { query: ITEM_NAME },
      call: retellCall(demoId('call_demo'), agentB),
    });
    const askedB = await ui.expectStatus('Agent von B fragt nach dem Gericht von A', 200, () =>
      post(app, FUNCTIONS_URL, askB, signature(askB, key, ts)),
    );
    const answerB = OrderCheckAnswerSchema.parse(askedB.json());
    ui.check(
      menuItemResult(answerB)?.outcome === 'not_found' && !askedB.body.includes(item.itemId),
      `B findet nichts von A → „${answerB.say}“`,
    );

    ui.print(
      '\n   Ein Anruf bei A: Beginn und Ende kommen je zweimal, wie bei einer Wiederholung durch Retell.',
    );
    const callId = demoId('call_demo');
    const started = JSON.stringify({ event: 'call_started', call: retellCall(callId, agentA) });
    const ended = JSON.stringify({
      event: 'call_ended',
      call: retellCall(callId, agentA, {
        end_timestamp: ts,
        duration_ms: CALL_SECONDS * 1_000,
        disconnection_reason: 'user_hangup',
      }),
    });
    const deliveries: ReadonlyArray<readonly [string, string]> = [
      ['call_started', started],
      ['call_started (Wiederholung)', started],
      ['call_ended', ended],
      ['call_ended (Wiederholung)', ended],
    ];
    for (const [label, raw] of deliveries) {
      await ui.expectStatus(label, 204, () => post(app, EVENTS_URL, raw, signature(raw, key, ts)));
    }
    const rows = (await voiceCallsOf(migrator, shopA.id)).filter(
      (row) => row.provider_call_id === callId,
    );
    const stored = await voiceCallsAsText(migrator, shopA.id);
    const storedClean = ![...TEST_PHONE_SPELLINGS, TRANSCRIPT_MARKER].some((secret) =>
      stored.includes(secret),
    );
    ui.check(
      rows.length === 1 && rows[0]?.duration_seconds === CALL_SECONDS && storedClean,
      `Eine Zeile für den Anruf, Dauer ${rows[0]?.duration_seconds ?? '?'} s, ohne Rufnummer und Gesprächstext`,
    );

    ui.print(
      '\n   Der Agent von A wird widerrufen, über den Weg von pnpm voice:revoke-agent. Danach kommt er nicht mehr durch.',
    );
    const revoked = await revokeVoiceAgentForTenant(shopA.id, agentA, NOW);
    ui.check(revoked.ok && revoked.status === 'revoked', 'Agent von A widerrufen');
    const afterAsk = JSON.stringify({
      name: 'check_menu_item',
      args: { query: ITEM_NAME },
      call: retellCall(demoId('call_demo'), agentA),
    });
    const handedOver = await ui.expectStatus('Funktionsaufruf des widerrufenen Agenten', 200, () =>
      post(app, FUNCTIONS_URL, afterAsk, signature(afterAsk, key, ts)),
    );
    const handOver = OrderCheckAnswerSchema.parse(handedOver.json());
    ui.check(
      !handOver.ok && handOver.next_step === 'hand_to_human',
      `Übergabe an einen Menschen → „${handOver.say}“`,
    );
    const afterEvent = JSON.stringify({
      event: 'call_started',
      call: retellCall(demoId('call_demo'), agentA),
    });
    await ui.expectStatus('Anruf-Ereignis des widerrufenen Agenten', 404, () =>
      post(app, EVENTS_URL, afterEvent, signature(afterEvent, key, ts)),
    );
    const again = await revokeVoiceAgentForTenant(shopA.id, agentA, new Date(ts + 60_000));
    ui.check(
      again.ok && again.status === 'already_revoked',
      'Zweiter Widerruf → schon widerrufen, nichts geändert',
    );
  } finally {
    await app.close();
  }

  const log = lines.join('\n');
  const leaks = [...TEST_PHONE_SPELLINGS, TRANSCRIPT_MARKER, key].filter((secret) =>
    log.includes(secret),
  );
  ui.check(
    lines.length > 0 && leaks.length === 0,
    `Protokoll (${lines.length} Zeilen) durchsucht: keine Testnummer, kein Gesprächstext, kein Schlüssel`,
  );
}
