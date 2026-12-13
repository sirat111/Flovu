import type { ModuleContext, TenantScope, TimerTenantResult } from '@fluvo/core';
import { listTenantsWithDueVoiceSync } from '@fluvo/db';
import { callAuditTimer, type VoiceCallAuditOptions } from './call-audit.js';
import { driftTimer, type VoiceDriftTimerOptions } from './drift-check.js';
import { markedMenuEventTypes, markVoiceSyncForMenuChange } from './sync-events.js';
import { syncInScope } from './sync-agent.js';
import {
  bookReported,
  countSetupAttempt,
  holdBack,
  remindFailed,
  type VoiceAgentSyncDeps,
} from './sync-state.js';

// Modul `voice` am Verteiler (ADR 0056 Punkt 4, ADR 0068 Punkt 6): Es markiert den Abgleich-Stand bei Kartenereignissen
// und gleicht im Takt gebündelt mit dem Anbieter ab. Ohne Einstellungen für den Abgleich (kein Verwaltungs-Schlüssel
// oder keine Server-Adresse) gibt es keinen Takt; markiert wird trotzdem. Dazu zwei Nachkontrollen, je nur mit ihren
// Einstellungen: der Abgleich der Anrufe mit der Anrufliste des Anbieters (`call-audit.ts`) und der tägliche
// Drift-Abgleich der veröffentlichten Einrichtung (`drift-check.ts`). `apps/api` ruft die Anmeldung.

export const VOICE_MODULE_KEY = 'voice';

// Bauwerte (änderbar): alle 30 Sekunden, höchstens 5 Restaurants je Lauf, damit ein Lauf die Grenze des Anbieters
// (50 Anfragen je 10 Sekunden) nicht allein aufbraucht.
const SYNC_TIMER = 'voice_sync';
const SYNC_INTERVAL_MS = 30_000;
const SYNC_TENANTS_PER_PASS = 5;

// Restaurants mit fälligem Abgleich, höchstens `limit`, das am längsten fällige zuerst.
export type ListDueVoiceSyncTenants = (
  now: Date,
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

  registerSyncTimer(ctx, options.sync);
  if (options.callAudit !== undefined) ctx.timers.every(callAuditTimer(options.callAudit));
  if (options.drift !== undefined) ctx.timers.every(driftTimer(options.drift));
}

function registerSyncTimer(ctx: ModuleContext, sync: VoiceSyncTimerOptions | undefined): void {
  if (sync === undefined) return;
  const listDue = sync.listDueTenants ?? listTenantsWithDueVoiceSync;
  ctx.timers.every({
    name: SYNC_TIMER,
    intervalMs: SYNC_INTERVAL_MS,
    listTenants: (now) => listDue(now, sync.deps.admin.templateVersion, SYNC_TENANTS_PER_PASS),
    runTenant: (scope, now) => syncTenant(sync.deps, scope, now),
    // Ein Wurf irgendwo im Lauf, auch beim Melden: Er zählt nicht als Versuch, hält das Restaurant aber zurück, damit es
    // die übrigen nicht verdrängt. Gemeldet wird er vom Durchlauf.
    onRunFailed: (scope, now) => scope.transaction((tx) => holdBack(tx, now)),
  });
}

// Ein Restaurant im Takt, mit der Zeit seines Laufs und über den Zugang des Durchlaufs. An den Meldeweg geht nur Code
// und HTTP-Status: beim Schritt nach `failed` (auch `spec_invalid` und das sechste `no_agent` oder `not_managed`), bei
// verlorener Sperre und als tägliche Erinnerung an einen liegengebliebenen `failed`; gebucht, dass gemeldet wurde, wird
// erst, wenn die Meldung übergeben ist. Ein gescheiterter Versuch, der noch nicht aufgibt, und ein Entwurf, der
// unveröffentlicht bleibt, stehen nur im Log, ebenso eine Sperre, die ein Widerruf beendet hat. Drosselt der Anbieter,
// endet der Lauf für die übrigen.
async function syncTenant(
  deps: VoiceAgentSyncDeps,
  scope: TenantScope,
  now: Date,
): Promise<TimerTenantResult> {
  const outcome = await syncInScope(scope, deps, { trigger: 'automatic' }, now);
  const { result } = outcome;
  if (result.ok) {
    return outcome.publishPending ? { logs: [{ level: 'warn', code: 'publish_pending' }] } : {};
  }
  switch (result.error) {
    case 'failed':
      return remindFailed(scope, now);
    case 'spec_invalid':
      return { notices: [{ code: 'spec_invalid' }], afterNotices: () => bookReported(scope, now) };
    case 'no_agent':
    case 'not_managed':
      return countSetupAttempt(scope, result.error, now);
    case 'lease_lost':
      return outcome.retired
        ? { logs: [{ level: 'info', code: 'retired' }] }
        : { notices: [{ code: 'lease_lost' }] };
    case 'busy':
      // Nichts gebucht: zurückhalten wie nach einem Wurf.
      await scope.transaction((tx) => holdBack(tx, now));
      return { logs: [{ level: 'warn', code: 'busy' }] };
    case 'provider_error': {
      const status = result.http_status === undefined ? {} : { httpStatus: result.http_status };
      const stop = result.code === 'rate_limited' ? { stopPass: true } : {};
      if (result.status !== 'failed') {
        return { logs: [{ level: 'warn', code: result.code, ...status }], ...stop };
      }
      return {
        notices: [{ code: result.code, ...status }],
        afterNotices: () => bookReported(scope, now),
        ...stop,
      };
    }
  }
}
