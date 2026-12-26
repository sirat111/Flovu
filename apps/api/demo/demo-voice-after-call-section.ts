import { randomBytes, randomUUID } from 'node:crypto';
import { createEventRegistry, runTimerPass, type TimerPassSummary } from '@fluvo/core';
import { listTenantsWithDueVoiceCallAudit, listTenantsWithDueVoiceDrift } from '@fluvo/db';
import {
  fakeProviderId,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  voiceAgentSyncOf,
  voiceCallsOf,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  publishVoiceAgent,
  recordCallStarted,
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  createFakeCallHistory,
  type FakeAgentAdminCall,
} from '@fluvo/module-voice/testing';
import type { ErrorReport, VoiceCallHistoryEntry } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  postRetellSigned,
  retellSignature,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Abschnitt „Telefon-KI: Nachkontrolle nach dem Anruf“ der Vorführung, ohne Retell-Konto: Anrufliste und Verwaltung
// des Anbieters sind die Attrappen aus `@fluvo/module-voice/testing`, die Uhr ist gestellt. Die beiden Takte des Moduls
// `voice` laufen über den Takt-Durchlauf des Kerns, ihr Rundblick ist der echte, beschränkt auf die Restaurants dieses
// Abschnitts. Der Abgleich der Anrufe trägt ein verlorenes Ende nach und legt einen fehlenden Anruf an; der tägliche
// Drift-Abgleich meldet eine verstellte oder fremd veröffentlichte Einrichtung, ohne etwas zu reparieren. Zum Schluss
// ein Anruf-Ende durch die Höchstdauer über den Eingang von Retell, selbst signiert. Alles erfunden; die Ausgabe nennt
// weder IDs noch Rufnummern.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const SERVER = 'https://flovu-demo.invalid';
const EVENTS_URL = '/api/voice/retell/events';
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const AUDIT_TIMER = 'voice_call_audit';
const DRIFT_TIMER = 'voice_drift';

// Unter dieser Art meldet die App die Meldungen der beiden Takte an den Meldeweg (Zuordnung je Takt in `background-loops.ts`).
const REPORT_KIND: Readonly<Record<string, string>> = {
  [AUDIT_TIMER]: 'server.voice_metering_gap',
  [DRIFT_TIMER]: 'server.voice_config_drift',
};

const NOTICE_LABELS: Readonly<Record<string, string>> = {
  end_missing: 'end_missing (Ende kam nie an, Dauer nachgetragen)',
  call_missing: 'call_missing (Anruf fehlte ganz, angelegt)',
  quote_lost: 'quote_lost (gültiges Angebot ohne Bestellung, wie beim Ende-Ereignis)',
  verify_mismatch: 'verify_mismatch (Einrichtung beim Anbieter verstellt)',
  foreign_publish: 'foreign_publish (fremde Version veröffentlicht)',
};

const CHANGING: readonly FakeAgentAdminCall['method'][] = ['createAgent', 'writeDraft', 'publish'];

async function seedShop(migrator: Migrator, name: string, dishes: readonly string[]) {
  const { id } = await seedTenant(migrator, { name });
  const menu = await seedMenu(migrator, id);
  const category = await seedCategory(migrator, id, menu, { name: 'Speisen' });
  for (const [i, dish] of dishes.entries()) {
    const item = await seedItem(migrator, id, category, { name: dish, sortOrder: i });
    await seedVariant(migrator, id, item, { name: 'Standard', priceCents: 850 + i * 100 });
  }
  return id;
}

// Ein beendeter Anruf, wie ihn die Anrufliste des Anbieters führt.
function listed(agentId: string, callId: string, startedAt: Date, seconds: number) {
  const entry: VoiceCallHistoryEntry = {
    provider_call_id: callId,
    provider_agent_id: agentId,
    status: 'ended',
    started_at: startedAt,
    ended_at: new Date(startedAt.getTime() + seconds * 1_000),
    duration_seconds: seconds,
    end_reason: { kind: 'normal', code: 'caller_hangup' },
  };
  return entry;
}

async function callRowId(migrator: Migrator, tenantId: string, callId: string): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(
      'select id from voice_calls where provider_call_id = $1',
      [callId],
    );
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('Vorführung: Anruf fehlt');
    return id;
  });
}

// Ein Angebot des Gesprächs, das beim Ende des Anrufs noch gilt, wie `quote_order` es ablegt; erfundener Entwurf ohne
// Kontaktdaten.
async function seedQuote(migrator: Migrator, tenantId: string, conversationRef: string) {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into order_quotes (tenant_id, id, conversation_ref, draft, total_cents, created_at, expires_at)
       values ($1, $2, $3, $4::jsonb, 850, $5, $6)`,
      [
        tenantId,
        randomUUID(),
        conversationRef,
        JSON.stringify({
          order_type: 'pickup',
          items: [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }],
        }),
        at(-hours(2) + minutes(1)),
        at(-hours(2) + minutes(11)),
      ],
    );
  });
}

async function quotesOf(migrator: Migrator, tenantId: string, conversationRef: string) {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query('select 1 from order_quotes where conversation_ref = $1', [
      conversationRef,
    ]);
    return res.rowCount ?? 0;
  });
}

export async function demoVoiceAfterCall(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    53,
    'Telefon-KI: Nachkontrolle nach dem Anruf',
    'Jede Telefonminute gehört einem Restaurant. Geht das Ende eines Anrufs auf dem Weg zu flovu verloren, holt ein Takt es aus der Anrufliste des Anbieters nach, die er nur einen Tag aufbewahrt. Ein zweiter Takt prüft täglich, ob beim Anbieter noch die Einrichtung live ist, die flovu veröffentlicht hat. Beide melden nur; sie reparieren nichts an der Einrichtung. Anbieter als Attrappe, Uhr gestellt.',
  );

  let clock = T0;
  const admin = createFakeAgentAdmin();
  const history = createFakeCallHistory();
  const deps: VoiceAgentSyncDeps = {
    admin,
    serverBaseUrl: SERVER,
    autoPublish: 'off',
    now: () => clock,
    newLeaseToken: () => randomUUID(),
  };

  const a = await seedShop(migrator, 'Pizzeria Nachkontrolle A (erfunden)', [
    'Pizza Margherita',
    'Pizza Funghi',
  ]);
  const b = await seedShop(migrator, 'Imbiss Nachkontrolle B (erfunden)', ['Currywurst']);
  const mine = new Set([a, b]);
  const nameOf = (tenantId: string): string => (tenantId === a ? 'A' : tenantId === b ? 'B' : '?');

  const agents = new Map<string, string>();
  for (const tenantId of [a, b]) {
    const created = await createVoiceAgent(deps, tenantId);
    if (!created.ok) throw new Error(`Vorführung: Anlegen scheiterte (${created.error})`);
    const published = await publishVoiceAgent(deps, tenantId);
    if (!published.ok) throw new Error(`Vorführung: Veröffentlichen scheiterte`);
    agents.set(tenantId, created.provider_agent_id);
  }
  const agentA = agents.get(a);
  const agentB = agents.get(b);
  if (agentA === undefined || agentB === undefined) throw new Error('Vorführung: kein Agent');
  ui.print(
    '\n   Pizzeria Nachkontrolle A und Imbiss Nachkontrolle B (beide erfunden): je eine Telefon-KI, angelegt und veröffentlicht (Version 0).',
  );

  // Das Modul `voice` mit beiden Nachkontrollen; der Rundblick ist der echte, beschränkt auf A und B.
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      callAudit: {
        history,
        listDueTenants: async (now, limit) =>
          (await listTenantsWithDueVoiceCallAudit(now, 100_000))
            .filter((t) => mine.has(t))
            .slice(0, limit),
      },
      drift: {
        deps,
        listDueTenants: async (now, role, limit) =>
          (await listTenantsWithDueVoiceDrift(now, role, 100_000))
            .filter((t) => mine.has(t))
            .slice(0, limit),
      },
    });
  });
  const passAt = (timer: string, when: Date): Promise<TimerPassSummary> => {
    clock = when;
    return runTimerPass(registry, { now: () => clock, names: [timer] });
  };
  const showNotices = (summary: TimerPassSummary): string[] => {
    const own = summary.notices.filter((notice) => mine.has(notice.tenantId));
    for (const notice of own) {
      ui.print(
        `   Meldung an den Meldeweg (${REPORT_KIND[notice.timer] ?? '?'}): Restaurant ${nameOf(notice.tenantId)}, ${NOTICE_LABELS[notice.code] ?? notice.code}`,
      );
    }
    return own.map((notice) => `${nameOf(notice.tenantId)}:${notice.code}`).sort();
  };

  // Abgleich der Anrufe: ein verlorenes Ende, ein ganz fehlender Anruf.
  ui.print(
    '\n   1. Bei A begann vor zwei Stunden ein Anruf; Retell hat ihn beendet (5 Minuten), das Ende kam bei flovu nie an.' +
      '\n      Zum Gespräch liegt noch ein gültiges Angebot.' +
      '\n   2. Vor drei Stunden lief bei A ein zweiter Anruf (95 Sekunden), von dem bei flovu gar nichts ankam.' +
      '\n   Der Takt voice_call_audit läuft:',
  );
  const endless = fakeProviderId('call_demo');
  const started = await recordCallStarted(a, {
    kind: 'call_started',
    provider: 'retell',
    provider_call_id: endless,
    provider_agent_id: agentA,
    started_at: at(-hours(2)),
  });
  if (!started.ok) throw new Error('Vorführung: Anruf ließ sich nicht anlegen');
  const conversation = await callRowId(migrator, a, endless);
  await seedQuote(migrator, a, conversation);
  const missing = fakeProviderId('call_demo');
  history.addCall(listed(agentA, endless, at(-hours(2)), 300));
  history.addCall(listed(agentA, missing, at(-hours(3)), 95));
  const callBefore = (await voiceCallsOf(migrator, a)).find(
    (row) => row.provider_call_id === endless,
  );
  ui.check(
    callBefore?.ended_at === null && callBefore.duration_seconds === null,
    'Vorher: Der Anruf steht ohne Ende und ohne Dauer in der Anrufliste von flovu',
  );

  const firstAudit = await passAt(AUDIT_TIMER, T0);
  const firstNotices = showNotices(firstAudit);
  const calls = await voiceCallsOf(migrator, a);
  const filled = calls.find((row) => row.provider_call_id === endless);
  const added = calls.find((row) => row.provider_call_id === missing);
  ui.check(
    filled?.duration_seconds === 300 && filled.outcome === 'no_order',
    'Dauer nachgetragen: 300 Sekunden, Ergebnis „keine Bestellung“',
  );
  ui.check(
    (await quotesOf(migrator, a, conversation)) === 0,
    'Das Angebot des Gesprächs ist verworfen, wie bei einem pünktlichen Ende',
  );
  ui.check(
    added?.duration_seconds === 95 && added.outcome === 'no_order',
    'Der fehlende Anruf ist angelegt: 95 Sekunden, keine Bestellung',
  );
  ui.check(
    JSON.stringify(firstNotices) ===
      JSON.stringify(['A:call_missing', 'A:end_missing', 'A:quote_lost']),
    'Je eine Meldung end_missing, call_missing und quote_lost für A, nur mit Restaurant und festem Grund; für B nichts',
  );
  ui.check(
    !JSON.stringify(firstAudit.notices).includes(endless) &&
      !JSON.stringify(firstAudit.notices).includes(missing),
    'Keine Anruf-Kennung in den Meldungen',
  );

  ui.print('\n   Zweiter Lauf, sechs Stunden später:');
  const requestsBefore = history.requests.length;
  const early = await passAt(AUDIT_TIMER, at(hours(6) - minutes(1)));
  ui.check(
    history.requests.length === requestsBefore && early.notices.length === 0,
    'Eine Minute vor der Zeit: Die Anrufliste wird nicht gefragt',
  );
  const secondAudit = await passAt(AUDIT_TIMER, at(hours(6)));
  ui.check(
    history.requests.length > requestsBefore &&
      showNotices(secondAudit).length === 0 &&
      JSON.stringify(await voiceCallsOf(migrator, a)) === JSON.stringify(calls),
    'Nach sechs Stunden: Liste erneut gelesen, nichts geändert, nichts gemeldet',
  );

  // Drift-Abgleich.
  ui.print(
    '\n   3. Bei A verstellt jemand im Dashboard die Hörhilfe der veröffentlichten Version; bei B veröffentlicht' +
      '\n      jemand außerhalb von flovu eine neue Version. Der tägliche Takt voice_drift läuft:',
  );
  const liveSpec = admin.agent(agentA)?.specs.get(0);
  if (liveSpec === undefined) throw new Error('Vorführung: keine veröffentlichte Version');
  admin.tamper(agentA, 0, { ...liveSpec, menu_names: ['Pizza Fremd (erfunden)'] });
  admin.publishForeign(agentB);
  const callsBeforeDrift = admin.calls.length;
  const drift = await passAt(DRIFT_TIMER, at(hours(6)));
  const driftNotices = showNotices(drift);
  const driftCalls = admin.calls.slice(callsBeforeDrift);
  ui.check(
    JSON.stringify(driftNotices) === JSON.stringify(['A:verify_mismatch', 'B:foreign_publish']),
    'A meldet verify_mismatch, B meldet foreign_publish',
  );
  ui.check(
    driftCalls.length === 2 && driftCalls.every((call) => call.method === 'checkLive'),
    'Beim Anbieter nur je eine Prüfung der Live-Version',
  );
  ui.check(
    driftCalls.every((call) => !CHANGING.includes(call.method)) &&
      JSON.stringify(admin.agent(agentA)?.publishedVersions) === '[0]' &&
      JSON.stringify(admin.agent(agentB)?.publishedVersions) === '[0,1]',
    'Nichts repariert, nichts geschrieben, nichts veröffentlicht: Das macht ein Mensch per Befehl',
  );
  ui.check(
    (await voiceAgentSyncOf(migrator, a))?.['published_version'] === 0 &&
      (await voiceAgentSyncOf(migrator, b))?.['published_version'] === 0,
    'Der Abgleich-Stand von flovu bleibt unverändert bei Version 0',
  );
  const sameDay = await passAt(DRIFT_TIMER, at(hours(12)));
  ui.check(
    admin.calls.length === callsBeforeDrift + 2 && sameDay.notices.length === 0,
    'Am selben Tag prüft der Takt nicht noch einmal und meldet nicht doppelt',
  );

  // Ende durch die Höchstdauer über den Eingang von Retell.
  ui.print(
    '\n   4. Ein Anruf bei A endet, weil er die Höchstdauer erreicht hat; Retell schickt das Ende zweimal:',
  );
  const key = `key_demo_${randomBytes(24).toString('hex')}`;
  const reports: ErrorReport[] = [];
  const endedAt = at(hours(12));
  const app = buildApp({
    deps: clockAt(endedAt),
    // `inject` schickt von Loopback; nur diese Quelle steht in der Liste der Absender.
    voice: { retellApiKeys: [key], retellSourceIps: ['127.0.0.1'] },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
  });
  const longCall = fakeProviderId('call_demo');
  const ended = JSON.stringify({
    event: 'call_ended',
    call: {
      call_id: longCall,
      agent_id: agentA,
      call_type: 'phone_call',
      start_timestamp: endedAt.getTime() - minutes(15),
      end_timestamp: endedAt.getTime(),
      duration_ms: minutes(15),
      disconnection_reason: 'max_duration_reached',
    },
  });
  try {
    for (const label of ['call_ended (Höchstdauer)', 'call_ended (Wiederholung)']) {
      await ui.expectStatus(label, 204, () =>
        postRetellSigned(app, EVENTS_URL, ended, retellSignature(ended, key, endedAt.getTime())),
      );
    }
  } finally {
    await app.close();
  }
  const maxDuration = reports.filter((report) => report.kind === 'server.voice_max_duration');
  for (const report of maxDuration) {
    ui.print(
      `   Meldung an den Meldeweg (${report.kind}): Restaurant ${nameOf(report.tenant_id ?? '')}, Grund ${report.error_type ?? '?'}`,
    );
  }
  ui.check(
    maxDuration.length === 1 &&
      maxDuration[0]?.tenant_id === a &&
      maxDuration[0].error_type === 'max_duration',
    'Genau eine Meldung server.voice_max_duration für A, auch beim wiederholten Ende',
  );
  ui.check(!JSON.stringify(reports).includes(longCall), 'Keine Anruf-Kennung in der Meldung');
  const longRow = (await voiceCallsOf(migrator, a)).find(
    (row) => row.provider_call_id === longCall,
  );
  ui.check(longRow?.duration_seconds === 900, 'Die Dauer ist gebucht: 15 Minuten');
}
