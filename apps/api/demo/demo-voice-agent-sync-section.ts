import { randomUUID } from 'node:crypto';
import {
  changeMenuItemDetails,
  createEventRegistry,
  runDispatchPass,
  runTimerPass,
  setMenuItemAvailability,
  type TimerPassSummary,
} from '@fluvo/core';
import { listTenantsWithDueVoiceSync, withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  voiceAgentSyncOf,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  registerVoiceModule,
  syncVoiceAgent,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import {
  createFakeAgentAdmin,
  type FakeAgentAdmin,
  type FakeAgentAdminCall,
} from '@fluvo/module-voice/testing';
import type { AgentSpec, ErrorReport, VoiceAutoPublish } from '@fluvo/schemas';
import { publishVoiceAgentForTenant } from '../ops/publish-voice-agent-write.js';
import { restoreVoiceAgentForTenant } from '../ops/restore-voice-agent-write.js';
import { revokeVoiceAgentForTenant } from '../ops/revoke-voice-agent-write.js';
import { runSyncVoiceAgent } from '../ops/run-sync-voice-agent.js';
import { syncVoiceAgentForTenant } from '../ops/sync-voice-agent-write.js';
import { buildApp } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Abschnitt „Anrufmanager KI: Abgleich mit Retell“ der Vorführung (ADR 0068), ohne Retell-Konto: Retell ist eine
// Attrappe, die jeden Aufruf mitzählt und dieselbe Prüfliste anwendet wie der echte Adapter; die Uhr ist gestellt.
// Kartenänderungen laufen über die Befehle des Kerns und den echten Verteiler, der den Abgleich-Stand markiert; der echte
// Abgleich-Takt des Moduls `voice` gleicht danach gebündelt ab — nach zwei Minuten Ruhe, spätestens nach fünfzehn. flovu
// legt die Telefon-KI eines Restaurants als Entwurf an und schreibt nach einer Kartenänderung genau einmal den
// vollständigen Stand. Live geht ein Entwurf per Befehl oder, mit dem Schalter `data_only`, nach einer reinen
// Namensänderung; eine neue Server-Adresse oder ein neuer Restaurantname nie von selbst, ein gescheitertes
// Veröffentlichen holt der Takt nach seinem Rückzug nach. „Gerade nicht verfügbar“ ruft Retell nicht; Fehler führen zu Rückzug
// nach `next_attempt_at` und nach sechs Versuchen zu `failed` mit einer Meldung, ein geteilter Live-Ablauf sofort; von
// zwei gleichzeitigen Abgleichen schreibt nur einer; ein Befehl stellt die vorige veröffentlichte Fassung wieder her;
// Restaurant B bleibt unberührt; die tägliche Prüfung findet auch einen
// neuen Restaurantnamen, für den es kein Ereignis gibt; nach dem Widerruf ruht der Abgleich. Zum Schluss
// meldet der Wächter über den Anbieter einen Ausfall. Einige Schritte stoßen den
// Abgleich wie der Befehl von Hand an. Alles erfunden; der Server liegt unter `.invalid`.

const SERVER = 'https://flovu-demo.invalid';
const NEW_SERVER = 'https://flovu-demo-neu.invalid';
const seconds = (n: number): number => n * 1_000;
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const after = (from: Date, ms: number): Date => new Date(from.getTime() + ms);

// Ein erfundener Inhaber als Akteur der Kartenbefehle.
const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000d1' } as const;

const DISHES = ['Pizza Margherita', 'Pizza Salami', 'Pizza Tonno', 'Nudeln Hausart'] as const;

const METHOD_LABELS: Readonly<Record<FakeAgentAdminCall['method'], string>> = {
  createAgent: 'anlegen',
  writeDraft: 'Entwurf schreiben',
  publish: 'veröffentlichen',
  readBack: 'zurücklesen',
  checkPublished: 'frühere Fassung prüfen',
  checkLive: 'live prüfen',
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: 'pending (offen)',
  synced: 'synced (abgeglichen)',
  failed: 'failed (aufgegeben)',
  retired: 'retired (ruht endgültig)',
};

async function seedShop(migrator: Migrator, name: string, dishes: readonly string[]) {
  const { id } = await seedTenant(migrator, { name });
  const menu = await seedMenu(migrator, id);
  const category = await seedCategory(migrator, id, menu, { name: 'Speisen' });
  for (const [i, dish] of dishes.entries()) {
    const item = await seedItem(migrator, id, category, { name: dish, sortOrder: i });
    await seedVariant(migrator, id, item, { name: 'Standard', priceCents: 800 + i * 50 });
  }
  return id;
}

async function change(
  migrator: Migrator,
  tenantId: string,
  statement: string,
  params: readonly unknown[],
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(statement, [...params]);
  });
}

async function syncState(migrator: Migrator, tenantId: string): Promise<Record<string, unknown>> {
  const row = await voiceAgentSyncOf(migrator, tenantId);
  if (row === undefined) throw new Error('Vorführung: kein Abgleich-Stand');
  return row;
}

// Der Befehl `pnpm voice:sync-agent` mit seinen echten Texten, gegen die Attrappe statt Retell. Umgebung erfunden: ein
// unechter Schlüssel, der Server unter `.invalid`.
const DEMO_ENV = {
  PGHOST: 'localhost',
  FLOVU_RETELL_ADMIN_API_KEY: 'key_unecht_vorfuehrung_0123456789',
  FLOVU_PUBLIC_HOST: 'flovu-demo.invalid',
} as const;

async function commandOutput(
  tenantId: string,
  deps: VoiceAgentSyncDeps,
): Promise<{ readonly code: number; readonly lines: readonly string[] }> {
  const lines: string[] = [];
  const keep = (text: string): void => {
    lines.push(text);
  };
  const code = await runSyncVoiceAgent(
    ['--tenant', tenantId],
    DEMO_ENV,
    {
      assertRuntimeEnv: () => undefined,
      pingRuntime: async () => undefined,
      create: async () => {
        throw new Error('Vorführung: kein Anlegen');
      },
      sync: (id) => syncVoiceAgentForTenant(id, deps),
    },
    { out: keep, err: keep },
  );
  return { code, lines };
}

// Abstand zu `from` in ganzen Minuten, für die Ausgabe.
const minutesAfter = (from: Date, value: Date): number =>
  Math.round((value.getTime() - from.getTime()) / 60_000);

// Kartenereignisse tragen die Zeit der Datenbank. Die gestellte Uhr beginnt deshalb bei der vollen Minute der
// Datenbank-Uhr; jede Zeit der Vorführung ist ein Abstand dazu oder zur Zeit einer Änderung.
async function startOfDemo(migrator: Migrator): Promise<Date> {
  const res = await migrator.query<{ at: Date }>(`select date_trunc('minute', now()) as at`);
  const at = res.rows[0]?.at;
  if (!(at instanceof Date)) throw new Error('Vorführung: keine Datenbank-Zeit');
  return at;
}

async function changedAt(migrator: Migrator, tenantId: string): Promise<Date> {
  const row = await voiceAgentSyncOf(migrator, tenantId);
  const at = row?.['changed_at'];
  if (!(at instanceof Date)) throw new Error('Vorführung: keine Änderungszeit');
  return at;
}

async function itemId(migrator: Migrator, tenantId: string, name: string): Promise<string> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ id: string }>(
      'select id from menu_items where tenant_id = $1 and name = $2',
      [tenantId, name],
    );
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('Vorführung: Gericht nicht gefunden');
    return id;
  });
}

export async function demoVoiceAgentSync(migrator: Migrator, ui: DemoUi): Promise<void> {
  const T0 = await startOfDemo(migrator);
  let clock = T0;
  let server = SERVER;
  const admin: FakeAgentAdmin = createFakeAgentAdmin();
  const deps = (autoPublish: VoiceAutoPublish = 'off'): VoiceAgentSyncDeps => ({
    admin,
    serverBaseUrl: server,
    autoPublish,
    now: () => clock,
    newLeaseToken: () => randomUUID(),
  });

  // Zähler der Aufrufe bei Retell: je Schritt die neuen Aufrufe, mit Gesamtzahl.
  let seen = 0;
  const callsSinceLastLook = (): FakeAgentAdminCall[] => {
    const fresh = admin.calls.slice(seen);
    seen = admin.calls.length;
    return fresh;
  };
  const showCalls = (): FakeAgentAdminCall[] => {
    const fresh = callsSinceLastLook();
    const list = fresh.map((call) => METHOD_LABELS[call.method]).join(', ');
    ui.print(
      `   Aufrufe bei Retell: ${fresh.length}${fresh.length > 0 ? ` (${list})` : ''} — insgesamt ${admin.calls.length}`,
    );
    return fresh;
  };
  const writes = (calls: readonly FakeAgentAdminCall[]): FakeAgentAdminCall[] =>
    calls.filter((call) => call.method === 'writeDraft');

  ui.heading(
    51,
    'Anrufmanager KI: Abgleich mit Retell',
    'flovu bringt die Einrichtung der Telefon-KI selbst zu Retell und hält sie aktuell: Ändert sich ein Name auf der Karte, markiert der Verteiler den Abgleich-Stand, und der Abgleich-Takt schreibt den Entwurf bei Retell gebündelt neu — nach zwei Minuten Ruhe, spätestens nach fünfzehn — und liest ihn zur Kontrolle zurück. Live geht ein Entwurf per Befehl oder, mit dem Schalter data_only, nach einer reinen Namensänderung selbst. Retell ist hier eine Attrappe, die jeden Aufruf zählt; die Uhr ist gestellt.',
  );

  const a = await seedShop(migrator, 'Pizzeria Abgleich A (erfunden)', DISHES);
  const b = await seedShop(migrator, 'Imbiss Abgleich B (erfunden)', ['Currywurst']);
  ui.print(
    '\n   Pizzeria Abgleich A (erfunden): drei Pizzen und Nudeln. Imbiss Abgleich B (erfunden): eine Currywurst.',
  );

  // Der echte Takt und der echte Verteiler mit dem Modul `voice`; der Rundblick ist der echte, beschränkt auf A und B.
  let mode: VoiceAutoPublish = 'off';
  const timerDeps: VoiceAgentSyncDeps = {
    admin,
    get serverBaseUrl() {
      return server;
    },
    get autoPublish() {
      return mode;
    },
    now: () => clock,
    newLeaseToken: () => randomUUID(),
  };
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {
      sync: {
        deps: timerDeps,
        listDueTenants: async (now, role, templateVersion, limit) =>
          (await listTenantsWithDueVoiceSync(now, role, templateVersion, 100_000))
            .filter((t) => t === a || t === b)
            .slice(0, limit),
      },
    });
  });
  const dispatch = () =>
    runDispatchPass(registry, { now: () => clock, listTenants: () => Promise.resolve([a, b]) });
  const passAt = (when: Date): Promise<TimerPassSummary> => {
    clock = when;
    return runTimerPass(registry, { now: () => clock });
  };
  // Umbenennen über den Kartenbefehl des Kerns zur Zeit `clock`: Es entsteht `menu_item.details_changed`.
  const renameByCommand = async (tenantId: string, from: string, to: string): Promise<void> => {
    const item = await itemId(migrator, tenantId, from);
    const result = await withTenant(tenantId, (tx) =>
      changeMenuItemDetails(tx, { ...OWNER, item_id: item, name: to }, { now: () => clock }),
    );
    if (!result.ok) throw new Error(`Vorführung: Umbenennen scheiterte (${result.error})`);
  };

  // 1. Anlegen.
  ui.print('\n   1. Telefon-KI für A und B anlegen (pnpm voice:sync-agent --create):');
  const createdA = await createVoiceAgent(deps(), a);
  const createdB = await createVoiceAgent(deps(), b);
  if (!createdA.ok || !createdB.ok) throw new Error('Vorführung: Anlegen scheiterte');
  const agentA = createdA.provider_agent_id;
  const agentB = createdB.provider_agent_id;
  showCalls();
  ui.check(
    createdA.status === 'synced' && createdB.status === 'synced',
    'Prüfliste bestanden, Ablauf und Agent als Entwurf angelegt, zurückgelesen: Stand synced',
  );
  ui.check(
    admin.agent(agentA)?.publishedVersions.length === 0,
    'Noch nichts veröffentlicht — Anrufe nimmt die KI erst nach dem Befehl',
  );
  const again = await createVoiceAgent(deps(), a);
  ui.check(
    !again.ok && again.error === 'agent_exists' && callsSinceLastLook().length === 0,
    'Ein zweites Anlegen für A meldet agent_exists und ruft Retell nicht',
  );
  const callsBeforeB = admin.calls.length;
  const rowB = await syncState(migrator, b);

  // 2. Veröffentlichen per Befehl.
  ui.print('\n   2. A per Befehl veröffentlichen (pnpm voice:publish-agent):');
  const published = await publishVoiceAgentForTenant(a, deps());
  showCalls();
  ui.check(
    published.ok && published.status === 'published' && published.published_version === 0,
    'Version 0 von A ist live',
  );

  // 3. Umbenennen → markiert, nach zwei Minuten Ruhe genau ein Schreibvorgang, Veröffentlichtes bleibt.
  ui.print(
    '\n   3. A benennt „Pizza Tonno“ in „Pizza Thunfisch“ um; der Verteiler markiert, der Takt läuft:',
  );
  await renameByCommand(a, 'Pizza Tonno', 'Pizza Thunfisch');
  await dispatch();
  const markedRow = await syncState(migrator, a);
  ui.check(
    markedRow['status'] === 'pending' && callsSinceLastLook().length === 0,
    'Der Verteiler markiert den Stand als pending, ohne Retell zu rufen',
  );
  const renamedAt = await changedAt(migrator, a);
  await passAt(after(renamedAt, minutes(1)));
  ui.check(
    callsSinceLastLook().length === 0,
    'Takt eine Minute nach der Änderung: noch kein Aufruf bei Retell',
  );
  await passAt(after(renamedAt, minutes(2)));
  const renamedCalls = showCalls();
  const written: AgentSpec | null | undefined = writes(renamedCalls)[0]?.spec;
  ui.check(
    writes(renamedCalls).length === 1 && (await syncState(migrator, a))['status'] === 'synced',
    'Takt nach zwei Minuten Ruhe: genau ein Schreibvorgang mit dem vollständigen Stand, zurückgelesen',
  );
  ui.check(
    written?.menu_names.includes('Pizza Thunfisch') === true &&
      !written.menu_names.includes('Pizza Tonno'),
    'Neuer Name in der Hörhilfe, alter Name nicht mehr',
  );
  ui.check(
    JSON.stringify(admin.agent(agentA)?.publishedVersions) === '[0]' &&
      admin.agent(agentA)?.latestVersion === 1,
    'Schalter aus: Live bleibt Version 0, der neue Stand liegt als Entwurf 1 bereit',
  );
  ui.print('\n   Der Befehl pnpm voice:sync-agent sagt dazu:');
  const said = await commandOutput(a, deps());
  for (const line of said.lines) ui.print(`   > ${line}`);
  ui.check(
    said.code === 0 && said.lines.some((line) => line.includes('Live-Fassung veraltet')),
    'Entwurf aktuell, aber die Live-Fassung ist veraltet: Der Befehl nennt den Weg zum Veröffentlichen',
  );

  ui.print('\n   Nächste Änderung, diesmal mit Schalter data_only (A benennt die Nudeln um):');
  mode = 'data_only';
  await renameByCommand(a, 'Nudeln Hausart', 'Nudeln al Forno');
  await dispatch();
  await passAt(after(await changedAt(migrator, a), minutes(2)));
  const autoCalls = showCalls();
  ui.check(
    autoCalls.map((call) => call.method).join(',') === 'writeDraft,readBack,publish',
    'Mit data_only geht eine reine Namensänderung nach der Gegenprobe vom Takt aus selbst live',
  );
  ui.check((await syncState(migrator, a))['published_version'] === 1, 'Live ist jetzt Version 1');
  mode = 'off';

  // 4. Gerade nicht verfügbar → nichts markiert, kein Aufruf.
  ui.print('\n   4. A setzt die Pizza Salami auf „gerade nicht verfügbar“ und erhöht einen Preis:');
  const before4 = await syncState(migrator, a);
  const salami = await itemId(migrator, a, 'Pizza Salami');
  const unavailable = await withTenant(a, (tx) =>
    setMenuItemAvailability(
      tx,
      { ...OWNER, item_id: salami, available: false },
      {
        now: () => clock,
      },
    ),
  );
  if (!unavailable.ok) throw new Error('Vorführung: Verfügbarkeit scheiterte');
  await change(migrator, a, 'update menu_item_variants set price_cents = price_cents + 50', []);
  await dispatch();
  ui.check(
    (await syncState(migrator, a))['change_seq'] === before4['change_seq'],
    'Der Verteiler stellt das Ereignis zu, markiert aber nichts',
  );
  await passAt(after(clock, minutes(3)));
  ui.check(
    callsSinceLastLook().length === 0,
    'Kein Aufruf bei Retell — Verfügbarkeit und Preis fragt die KI im Gespräch ab',
  );

  // 5. Zehn Änderungen in einer Minute → ein Schreibvorgang.
  ui.print('\n   5. A benennt zehnmal kurz hintereinander um:');
  let margherita = 'Pizza Margherita';
  for (let i = 1; i <= 10; i += 1) {
    await renameByCommand(a, margherita, `Pizza Margherita ${i}`);
    margherita = `Pizza Margherita ${i}`;
  }
  await dispatch();
  const lastChange = await changedAt(migrator, a);
  await passAt(after(lastChange, minutes(1)));
  ui.check(callsSinceLastLook().length === 0, 'Takt eine Minute nach der letzten Änderung: nichts');
  await passAt(after(lastChange, minutes(2)));
  const bundledCalls = showCalls();
  ui.check(
    writes(bundledCalls).length === 1 &&
      writes(bundledCalls)[0]?.spec?.menu_names.includes('Pizza Margherita 10') === true,
    'Takt zwei Minuten danach: zehn Änderungen, ein Schreibvorgang mit dem letzten Stand',
  );

  // 6. Gescheitertes Veröffentlichen → der Takt wartet den Rückzug ab und holt es nach.
  ui.print(
    '\n   6. Schalter data_only; A benennt die Pizza Thunfisch um, Retell lehnt das Veröffentlichen einmal ab:',
  );
  mode = 'data_only';
  await renameByCommand(a, 'Pizza Thunfisch', 'Pizza Thunfisch Zwiebel');
  await dispatch();
  admin.failNext('publish', 'server_error', { httpStatus: 503 });
  const publishFailedPass = await passAt(after(await changedAt(migrator, a), minutes(2)));
  const failedPublishCalls = showCalls();
  const afterPublishFailure = await syncState(migrator, a);
  ui.check(
    failedPublishCalls.map((call) => call.method).join(',') === 'writeDraft,readBack,publish' &&
      afterPublishFailure['status'] === 'synced' &&
      afterPublishFailure['attempts'] === 1,
    'Takt nach zwei Minuten: Entwurf abgeglichen, nur das Veröffentlichen scheiterte (server_error), ein Versuch gezählt',
  );
  ui.check(
    publishFailedPass.notices.length === 0 &&
      publishFailedPass.logs?.some(
        (line) => line.level === 'warn' && line.code === 'server_error',
      ) === true,
    'Keine Meldung an den Meldeweg, aber eine Warnung im Log mit Restaurant, Code und HTTP-Status',
  );
  const retryAt = afterPublishFailure['next_attempt_at'];
  if (!(retryAt instanceof Date)) throw new Error('Vorführung: kein Rückzug gebucht');
  await passAt(after(retryAt, -seconds(30)));
  ui.check(
    callsSinceLastLook().length === 0,
    'Takt eine halbe Minute vor dem Rückzug: kein Aufruf bei Retell',
  );
  await passAt(retryAt);
  const retriedCalls = showCalls();
  ui.check(
    retriedCalls.map((call) => call.method).join(',') === 'readBack,publish' &&
      (await syncState(migrator, a))['published_version'] === afterPublishFailure['draft_version'],
    'Takt nach einer Minute Rückzug: nichts neu geschrieben, zurückgelesen und veröffentlicht',
  );
  mode = 'off';

  // 7. Neue Server-Adresse → nie automatisch live.
  ui.print('\n   7. flovu zieht auf eine neue Server-Adresse um; Schalter data_only:');
  server = NEW_SERVER;
  const moved = await syncVoiceAgent(deps('data_only'), a, { trigger: 'automatic' });
  showCalls();
  ui.check(
    moved.ok && moved.outcome === 'written' && !moved.published,
    'Der Entwurf mit der neuen Adresse ist geschrieben, aber nicht live: das ist mehr als eine Namensänderung',
  );
  const movedLive = await publishVoiceAgentForTenant(a, deps());
  showCalls();
  ui.check(
    movedLive.ok && movedLive.status === 'published',
    'Live geht die neue Adresse nur per Befehl (pnpm voice:publish-agent)',
  );

  // 8. Fehler bei Retell → Rückzug nach `next_attempt_at`, nach 6 Versuchen aufgegeben und gemeldet.
  ui.print(
    '\n   8. Retell antwortet ab jetzt mit Fehlern (HTTP 503); A benennt die Pizza Salami um, der Takt läuft:',
  );
  await renameByCommand(a, 'Pizza Salami', 'Pizza Salami Piccante');
  await dispatch();
  const failingAt = await changedAt(migrator, a);
  for (let i = 0; i < 6; i += 1) {
    admin.failNext('writeDraft', 'server_error', { httpStatus: 503 });
  }
  let due = after(failingAt, minutes(2));
  const reported: TimerPassSummary['notices'][number][] = [];
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const summary = await passAt(due);
    reported.push(...summary.notices);
    const tried = writes(callsSinceLastLook()).length;
    const row = await syncState(migrator, a);
    const next = row['next_attempt_at'];
    const status = typeof row['status'] === 'string' ? row['status'] : '?';
    ui.print(
      `   Takt ${minutesAfter(failingAt, clock)} min nach der Änderung: ${tried} Schreibversuch, server_error → Stand ${STATUS_LABELS[status] ?? status}` +
        (next instanceof Date
          ? `, nächster Versuch nach ${minutesAfter(failingAt, next)} min`
          : ''),
    );
    if (!(next instanceof Date)) break;
    if (attempt === 1) {
      await passAt(after(next, -seconds(30)));
      ui.print(
        `   Takt eine halbe Minute davor: ${callsSinceLastLook().length} Aufrufe — der Rückzug hält`,
      );
    }
    due = next;
  }
  ui.check(
    (await syncState(migrator, a))['status'] === 'failed',
    'Rückzug 1, 2, 4, 8, 16 Minuten, nach sechs Versuchen aufgegeben (failed)',
  );
  for (const notice of reported) {
    ui.print(
      `   Meldung an den Meldeweg (server.voice_sync_failed): Restaurant ${notice.tenantId === a ? 'A' : '?'}, Code ${notice.code}` +
        (notice.httpStatus === undefined ? '' : `, HTTP ${notice.httpStatus} (nur im Log)`),
    );
  }
  ui.check(
    reported.length === 1 && reported[0]?.code === 'server_error' && reported[0].tenantId === a,
    'Genau eine Meldung beim Schritt nach failed, nur mit Restaurant und Code',
  );
  const resting = await syncVoiceAgent(deps(), a, { trigger: 'automatic' });
  ui.check(
    !resting.ok && resting.error === 'failed' && callsSinceLastLook().length === 0,
    'Ein automatischer Abgleich versucht es nicht mehr; Retell wird nicht gerufen',
  );
  const recovered = await syncVoiceAgent(deps(), a, { trigger: 'command' });
  showCalls();
  ui.check(
    recovered.ok && recovered.outcome === 'written' && recovered.status === 'synced',
    'Der Befehl pnpm voice:sync-agent holt den Abgleich zurück: synced',
  );

  // 9. Geteilter Live-Ablauf → sofort aufgegeben, nichts geschrieben.
  ui.print(
    '\n   9. Bei Retell hängen Entwurf und Live-Version am selben Ablauf (etwa nach einer Änderung im Dashboard); A benennt um:',
  );
  clock = after(clock, minutes(5));
  await change(migrator, a, 'update menu_items set name = $1 where name = $2', [
    'Pizza Salami Classica',
    'Pizza Salami Piccante',
  ]);
  admin.failNext('writeDraft', 'live_flow_shared');
  const shared = await syncVoiceAgent(deps(), a, { trigger: 'automatic' });
  callsSinceLastLook();
  const sharedRow = await syncState(migrator, a);
  ui.check(
    !shared.ok &&
      shared.error === 'provider_error' &&
      shared.code === 'live_flow_shared' &&
      sharedRow['status'] === 'failed' &&
      sharedRow['attempts'] === 1,
    'live_flow_shared: flovu schreibt nichts, was sofort live wäre, und gibt gleich beim ersten Mal auf (failed)',
  );
  const sharedRecovered = await syncVoiceAgent(deps(), a, { trigger: 'command' });
  showCalls();
  ui.check(
    sharedRecovered.ok && sharedRecovered.outcome === 'written',
    'Nachdem ein Mensch bei Retell nachgesehen hat, holt der Befehl den Abgleich zurück',
  );

  // 10. Zwei Abgleiche gleichzeitig.
  ui.print('\n   10. Zwei Abgleiche für A starten gleichzeitig:');
  await change(migrator, a, 'update menu_items set name = $1 where name = $2', [
    'Pizza Thunfisch Zwiebel Scharf',
    'Pizza Thunfisch Zwiebel',
  ]);
  let second: unknown;
  admin.duringNext('writeDraft', async () => {
    second = await syncVoiceAgent(deps(), a, { trigger: 'automatic' });
  });
  const first = await syncVoiceAgent(deps(), a, { trigger: 'automatic' });
  const parallelCalls = showCalls();
  ui.check(
    first.ok &&
      first.outcome === 'written' &&
      JSON.stringify(second) === JSON.stringify({ ok: false, error: 'busy' }) &&
      writes(parallelCalls).length === 1,
    'Der erste schreibt, der zweite meldet busy und schreibt nichts',
  );

  // 11. Rückweg: die vorige veröffentlichte Fassung wieder live, danach wieder vorwärts.
  ui.print('\n   11. Die neue Fassung taugt nicht; zurück zur vorigen (pnpm voice:restore-agent):');
  const liveBeforeRestore = (await syncState(migrator, a))['published_version'];
  const restored = await restoreVoiceAgentForTenant(a, deps());
  showCalls();
  if (!restored.ok) throw new Error('Vorführung: Wiederherstellen scheiterte');
  ui.check(
    restored.withdrawn_version === liveBeforeRestore &&
      restored.restored_version < restored.withdrawn_version &&
      (await syncState(migrator, a))['published_version'] === restored.restored_version,
    `Version ${restored.restored_version} gilt wieder statt Version ${restored.withdrawn_version}; der nächste Anruf hört sie, bei Retell ist nichts geändert`,
  );
  const heldBack = await syncVoiceAgent(deps('data_only'), a, { trigger: 'automatic' });
  ui.check(
    heldBack.ok &&
      (await syncState(migrator, a))['published_version'] === restored.restored_version,
    'Von selbst geht jetzt nichts live, auch nicht mit data_only',
  );
  const refused = await publishVoiceAgentForTenant(a, deps());
  const forward = await publishVoiceAgentForTenant(a, deps(), { replaceRestored: true });
  showCalls();
  ui.check(
    !refused.ok &&
      refused.error === 'restored_in_force' &&
      forward.ok &&
      (await syncState(migrator, a))['published_version'] === forward.published_version,
    'Vorwärts geht es erst wieder per Befehl und nur mit Ansage (pnpm voice:publish-agent --replace-restored)',
  );

  // 12. Restaurant B.
  ui.print('\n   12. Restaurant B:');
  const touchedB = admin.calls.slice(callsBeforeB).filter((call) => call.agentId === agentB);
  ui.check(touchedB.length === 0, 'Kein einziger Aufruf für den Agenten von B');
  ui.check(
    JSON.stringify(await syncState(migrator, b)) === JSON.stringify(rowB),
    'Abgleich-Stand von B unverändert',
  );

  // 13. Tägliche Prüfung: neuer Restaurantname ohne Ereignis, nicht automatisch live.
  ui.print(
    '\n   13. A heißt jetzt „Pizzeria Abgleich A Neu (erfunden)“ — dafür gibt es kein Kartenereignis; Schalter data_only:',
  );
  mode = 'data_only';
  await change(migrator, a, 'update tenants set name = $1 where id = $2', [
    'Pizzeria Abgleich A Neu (erfunden)',
    a,
  ]);
  const checkedA = (await syncState(migrator, a))['checked_at'];
  if (!(checkedA instanceof Date)) throw new Error('Vorführung: keine Prüfzeit');
  const liveBefore = JSON.stringify(admin.agent(agentA)?.publishedVersions);
  await passAt(after(checkedA, hours(23)));
  ui.check(
    callsSinceLastLook().filter((call) => call.agentId === agentA).length === 0,
    '23 Stunden nach der letzten Prüfung: noch nichts',
  );
  await passAt(after(checkedA, hours(24) + seconds(30)));
  const dailyAll = showCalls();
  const dailyCalls = dailyAll.filter((call) => call.agentId === agentA);
  const dailyB = dailyAll.filter((call) => call.agentId === agentB);
  ui.check(
    dailyCalls.map((call) => call.method).join(',') === 'writeDraft,readBack' &&
      writes(dailyCalls)[0]?.spec?.restaurant_name === 'Pizzeria Abgleich A Neu (erfunden)',
    'Nach einem Tag findet die tägliche Prüfung den neuen Namen und schreibt den Entwurf',
  );
  ui.check(
    JSON.stringify(admin.agent(agentA)?.publishedVersions) === liveBefore,
    'Nicht automatisch live, auch mit data_only: Ein neuer Restaurantname geht nur per Befehl live',
  );
  ui.check(
    dailyB.map((call) => call.method).join(',') === 'writeDraft,readBack' &&
      admin.agent(agentB)?.publishedVersions.length === 0,
    'Auch B prüft der Takt täglich: Sein Entwurf zieht die neue Server-Adresse aus Schritt 7 nach, live geht sie nur per Befehl',
  );
  mode = 'off';

  // 14. Widerruf.
  ui.print('\n   14. Der Agent von A wird widerrufen (pnpm voice:revoke-agent):');
  const revoked = await revokeVoiceAgentForTenant(a, agentA, clock);
  ui.check(revoked.ok && revoked.status === 'revoked', 'Agent von A widerrufen');
  ui.check(
    (await syncState(migrator, a))['status'] === 'retired',
    `Abgleich-Stand ${STATUS_LABELS['retired'] ?? 'retired'}`,
  );
  await change(migrator, a, 'update menu_items set name = $1 where name = $2', [
    'Pizza Salami Romana',
    'Pizza Salami Classica',
  ]);
  const afterRevoke = await syncVoiceAgent(deps(), a, { trigger: 'command' });
  ui.check(
    !afterRevoke.ok && afterRevoke.error === 'no_agent' && callsSinceLastLook().length === 0,
    'Nach dem Widerruf ruht der Abgleich: kein Agent, kein Aufruf bei Retell',
  );
  ui.print(`\n   Aufrufe bei Retell insgesamt: ${admin.calls.length}`);

  await showProviderOutage(ui, clock);
}

// 15. Ausfall des Anbieters: der echte Wächter des Servers mit gestellter Uhr, der Anbieter ist eine Attrappe.
async function showProviderOutage(ui: DemoUi, from: Date): Promise<void> {
  ui.print('\n   15. Retell fällt ganz aus; der Wächter fragt alle fünf Minuten nach:');
  let now = from;
  let answers = true;
  let next: (() => Promise<void>) | undefined;
  const reports: ErrorReport[] = [];
  const app = buildApp({
    deps: { ...defaultDeps(), now: () => now },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
    voiceProviderWatch: {
      initialDelayMs: minutes(1),
      intervalMs: minutes(5),
      probe: {
        provider: 'retell',
        check: () =>
          Promise.resolve(answers ? { ok: true } : ({ ok: false, error: 'server_error' } as const)),
      },
      ticker: {
        schedule(tick) {
          next = tick;
          return () => {
            next = undefined;
          };
        },
      },
    },
  });
  const probeAfterFiveMinutes = async (): Promise<number> => {
    now = after(now, minutes(5));
    await next?.();
    return reports.length;
  };
  try {
    await app.ready();
    answers = false;
    const single = await probeAfterFiveMinutes();
    answers = true;
    await probeAfterFiveMinutes();
    ui.check(single === 0 && reports.length === 0, 'Ein einzelner Aussetzer: keine Meldung');
    answers = false;
    const down = now;
    while (reports.length === 0 && minutesAfter(down, now) < 30) await probeAfterFiveMinutes();
    ui.check(
      reports.length === 1 && reports[0]?.kind === 'server.voice_provider_down',
      `Ausfall: Meldung an den Meldeweg nach ${minutesAfter(down, now)} Minuten, beim dritten Fehlschlag in Folge`,
    );
    for (let i = 0; i < 12; i += 1) await probeAfterFiveMinutes();
    ui.check(reports.length === 1, 'Eine Stunde später: keine zweite Meldung, nur Logzeilen');
  } finally {
    await app.close();
  }
}
