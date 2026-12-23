import type { ModuleContext, TenantScope, TimerTenantResult } from '@fluvo/core';
import { listTenantsWithDueVoiceSync } from '@fluvo/db';
import type { VoiceAgentRole } from '@fluvo/schemas';
import { callAuditTimer, type VoiceCallAuditOptions } from './call-audit.js';
import { driftTimer, type VoiceDriftTimerOptions } from './drift-check.js';
import {
  markedMenuEventTypes,
  markVoiceSyncForMenuChange,
  markVoiceSyncForTransferPhoneChange,
} from './sync-events.js';
import { syncInScope } from './sync-agent.js';
import {
  bookReported,
  countSetupAttempt,
  holdBack,
  remindFailed,
  roleCode,
  type RoleCode,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Modul `voice` am Verteiler (ADR 0056 Punkt 4, ADR 0068 Punkt 6): Es markiert den Abgleich-Stand bei Kartenereignissen
// (nur den Bestell-Agenten) und bei einer neuen zweiten Nummer (nur den Notfall-Agenten) und gleicht im Takt gebündelt
// mit dem Anbieter ab. Ohne Einstellungen für den Abgleich (kein Verwaltungs-Schlüssel oder keine Server-Adresse) gibt
// es keinen Takt; markiert wird trotzdem. Je Rolle ein eigener Takt mit eigenem Abstand: den des Notfall-Agenten nur,
// wenn die Einstellungen den Notfall-Teil tragen. Dazu zwei Nachkontrollen, je nur mit ihren Einstellungen: der Abgleich
// der Anrufe mit der Anrufliste des Anbieters (`call-audit.ts`) und der tägliche Drift-Abgleich der veröffentlichten
// Einrichtung (`drift-check.ts`, ebenfalls je Rolle). `apps/api` ruft die Anmeldung.

export const VOICE_MODULE_KEY = 'voice';

// Bauwerte (änderbar): alle 30 Sekunden, höchstens 5 Restaurants je Lauf, damit ein Lauf die Grenze des Anbieters
// (50 Anfragen je 10 Sekunden) nicht allein aufbraucht.
const SYNC_TIMER = 'voice_sync';
const FALLBACK_SYNC_TIMER = 'voice_fallback_sync';
const SYNC_INTERVAL_MS = 30_000;
const SYNC_TENANTS_PER_PASS = 5;

// Restaurants mit fälligem Abgleich ihres Agenten der Rolle, höchstens `limit`, das am längsten fällige zuerst.
export type ListDueVoiceSyncTenants = (
  now: Date,
  role: VoiceAgentRole,
  templateVersion: number,
  limit: number,
) => Promise<readonly string[]>;

export interface VoiceSyncTimerOptions {
  readonly deps: VoiceAgentSyncDeps;
  // Vorgabe: `listTenantsWithDueVoiceSync` aus `@fluvo/db`.
  readonly listDueTenants?: ListDueVoiceSyncTenants;
}

export interface VoiceModuleOptions {
  readonly sync?: VoiceSyncTimerOptions;
  // Ohne Anrufliste kein Abgleich der Anrufe.
  readonly callAudit?: VoiceCallAuditOptions;
  // Ohne Einstellungen kein Drift-Abgleich.
  readonly drift?: VoiceDriftTimerOptions;
}

export function registerVoiceModule(ctx: ModuleContext, options: VoiceModuleOptions): void {
  for (const type of markedMenuEventTypes()) ctx.events.on(type, markVoiceSyncForMenuChange);
  ctx.events.on('tenant.transfer_phone_changed', markVoiceSyncForTransferPhoneChange);

  registerSyncTimers(ctx, options.sync);
  if (options.callAudit !== undefined) ctx.timers.every(callAuditTimer(options.callAudit));
  registerDriftTimers(ctx, options.drift);
}

// Takt des Bestell-Agenten immer, der des Notfall-Agenten nur, wenn die Einstellungen den Notfall-Teil tragen.
function registerSyncTimers(ctx: ModuleContext, sync: VoiceSyncTimerOptions | undefined): void {
  if (sync === undefined) return;
  registerSyncTimerForRole(ctx, sync, 'order');
  if (sync.deps.fallback !== undefined) registerSyncTimerForRole(ctx, sync, 'fallback');
}

function registerSyncTimerForRole(
  ctx: ModuleContext,
  sync: VoiceSyncTimerOptions,
  role: VoiceAgentRole,
): void {
  const listDue = sync.listDueTenants ?? listTenantsWithDueVoiceSync;
  const admin = role === 'fallback' ? sync.deps.fallback?.admin : sync.deps.admin;
  const templateVersion = admin?.templateVersion ?? sync.deps.admin.templateVersion;
  ctx.timers.every({
    name: role === 'fallback' ? FALLBACK_SYNC_TIMER : SYNC_TIMER,
    intervalMs: SYNC_INTERVAL_MS,
    listTenants: (now) => listDue(now, role, templateVersion, SYNC_TENANTS_PER_PASS),
    runTenant: (scope, now) => syncTenant(sync.deps, role, scope, now),
    // Ein Wurf irgendwo im Lauf, auch beim Melden: Er zählt nicht als Versuch, hält aber nur den Stand dieser Rolle
    // zurück, damit das Restaurant die übrigen nicht verdrängt. Gemeldet wird er vom Durchlauf.
    onRunFailed: (scope, now) => scope.transaction((tx) => holdBack(tx, now, role)),
  });
}

// Takt des Bestell-Agenten immer, der des Notfall-Agenten nur mit dem Notfall-Teil; Meldecodes mit Präfix `fallback_`.
function registerDriftTimers(ctx: ModuleContext, drift: VoiceDriftTimerOptions | undefined): void {
  if (drift === undefined) return;
  ctx.timers.every(driftTimer(drift, 'order'));
  if (drift.deps.fallback !== undefined) ctx.timers.every(driftTimer(drift, 'fallback'));
}

// Ein Restaurant im Takt seiner Rolle, mit der Zeit seines Laufs und über den Zugang des Durchlaufs. An den Meldeweg
// geht nur Code und HTTP-Status, mit dem Präfix der Rolle: beim Schritt nach `failed` (auch `spec_invalid` und das
// sechste `no_agent` oder `not_managed`), bei verlorener Sperre und als tägliche Erinnerung an einen liegengebliebenen
// `failed`; gebucht, dass gemeldet wurde, wird erst, wenn die Meldung übergeben ist. Ein gescheiterter Versuch, der noch
// nicht aufgibt, und eine Sperre, die ein Widerruf beendet hat, stehen nur im Log. Der Notfall-Agent wird nie
// automatisch veröffentlicht: Ein neu geschriebener Entwurf (`written`, nicht veröffentlicht) geht sofort an den
// Meldeweg; ein bloß aktueller Entwurf (`unchanged`) mit ausstehendem Veröffentlichen bleibt eine Logzeile (der
// Drift-Abgleich erinnert täglich). Der Bestell-Agent steht bei ausstehendem Veröffentlichen wie bisher nur im Log.
// Passen die Namen der Karte nicht mehr in die Anweisungen, steht das ebenfalls im Log.
// Drosselt der Anbieter, endet der Lauf dieser Rolle für die übrigen.
async function syncTenant(
  deps: VoiceAgentSyncDeps,
  role: VoiceAgentRole,
  scope: TenantScope,
  now: Date,
): Promise<TimerTenantResult> {
  const code = roleCode(role);
  const outcome = await syncInScope(scope, deps, role, { trigger: 'automatic' }, now);
  const { result } = outcome;
  if (result.ok) {
    if (role === 'fallback' && outcome.publishPending && result.outcome === 'written') {
      return { notices: [{ code: code('publish_pending') }] };
    }
    const warnings = [
      ...(outcome.publishPending ? [code('publish_pending')] : []),
      ...(result.menu_names_left_out === true ? [code('menu_names_left_out')] : []),
    ];
    if (warnings.length === 0) return {};
    return { logs: warnings.map((warning) => ({ level: 'warn', code: warning })) };
  }
  return syncFailure(scope, role, code, result, outcome.retired, now);
}

async function syncFailure(
  scope: TenantScope,
  role: VoiceAgentRole,
  code: RoleCode,
  result: Extract<Awaited<ReturnType<typeof syncInScope>>['result'], { ok: false }>,
  retired: boolean,
  now: Date,
): Promise<TimerTenantResult> {
  switch (result.error) {
    case 'failed':
      return remindFailed(scope, now, role, code);
    case 'spec_invalid':
      return {
        notices: [{ code: code('spec_invalid') }],
        afterNotices: () => bookReported(scope, now, role),
      };
    case 'no_agent':
    case 'not_managed':
      return countSetupAttempt(scope, result.error, now, role, code);
    case 'lease_lost':
      return retired
        ? { logs: [{ level: 'info', code: code('retired') }] }
        : { notices: [{ code: code('lease_lost') }] };
    case 'busy':
      // Nichts gebucht: zurückhalten wie nach einem Wurf.
      await scope.transaction((tx) => holdBack(tx, now, role));
      return { logs: [{ level: 'warn', code: code('busy') }] };
    case 'provider_error': {
      const status = result.http_status === undefined ? {} : { httpStatus: result.http_status };
      const stop = result.code === 'rate_limited' ? { stopPass: true } : {};
      if (result.status !== 'failed') {
        return { logs: [{ level: 'warn', code: code(result.code), ...status }], ...stop };
      }
      return {
        notices: [{ code: code(result.code), ...status }],
        afterNotices: () => bookReported(scope, now, role),
        ...stop,
      };
    }
  }
}
