import { safeFailureSummary } from '@fluvo/db/maintenance';
import { RETELL_TEMPLATE_VERSION } from '@fluvo/module-voice';
import type { RestoreVoiceAgentResult } from '@fluvo/schemas';
import type { VoiceAdminConfig } from '../src/voice-env.js';
import { DATABASE_HOST_MESSAGES, isTestEnvironment } from './local-database.js';
import { parseRestoreVoiceAgentArgs } from './publish-voice-agent-args.js';
import { voiceAdminConfigOf } from './voice-admin-config.js';

// Ablauf von `pnpm voice:restore-agent` (Muster `voice:publish-agent`, gleicher Schalter), ohne Prozess-Seiteneffekte:
// stellt die vorige veröffentlichte Fassung des Bestell-Agenten wieder her. Ausgegeben werden nur Codes, Kennungen und
// Versionen, nie der Schlüssel.

type Env = Readonly<Record<string, string | undefined>>;

export type RestoreVoiceAgentForTenantResult =
  RestoreVoiceAgentResult | { readonly ok: false; readonly error: 'tenant_not_found' };

export interface RestoreVoiceAgentPorts {
  assertRuntimeEnv(env: Env): void;
  pingRuntime(): Promise<void>;
  restore(tenantId: string, config: VoiceAdminConfig): Promise<RestoreVoiceAgentForTenantResult>;
}

export interface RestoreVoiceAgentIo {
  out(text: string): void;
  err(text: string): void;
}

export const RESTORE_VOICE_AGENT_USAGE = [
  'Aufruf: pnpm voice:restore-agent --tenant <Tenant-ID>',
  '  stellt die vorige veröffentlichte Fassung des Bestell-Agenten dieses Restaurants wieder her; neue Anrufe hören sie sofort',
].join('\n');

type Refusal = Exclude<
  Extract<RestoreVoiceAgentForTenantResult, { ok: false }>['error'],
  'provider_error'
>;

const REFUSALS: Readonly<Record<Refusal, string>> = {
  tenant_not_found: 'Unter der Tenant-ID aus --tenant gibt es kein Restaurant.',
  no_agent: 'Das Restaurant hat keinen aktiven Bestell-Agenten.',
  not_managed: 'Der Agent ist von Hand eingetragen und hat keinen Abgleich-Stand.',
  no_previous_version:
    'Es gibt keine frühere veröffentlichte Fassung, die nicht schon zurückgenommen ist.',
  busy: 'Ein Abgleich läuft gerade. Später erneut versuchen.',
  lease_lost: 'Der Lauf wurde abgelöst oder der Agent widerrufen. Erneut versuchen.',
};

function failureLine(result: Extract<RestoreVoiceAgentForTenantResult, { ok: false }>): string {
  const unchanged = 'Nichts geändert: Es gilt weiter die bisherige Fassung.';
  if (result.error !== 'provider_error') {
    return `Abbruch (${result.error}): ${REFUSALS[result.error]} ${unchanged}`;
  }
  const http = result.http_status === undefined ? '' : `, HTTP ${result.http_status}`;
  return `Abbruch (provider_error ${result.code}${http}): Retell hat die frühere Fassung nicht als veröffentlicht bestätigt. ${unchanged}`;
}

// Server und Vorlage passen nur zusammen (ADR 0068). Nur eine Warnung: Ob die ältere Fassung am Server von heute
// trotzdem die bessere ist, entscheidet der Mensch.
function templateWarning(templateVersion: number): string | undefined {
  if (templateVersion === RETELL_TEMPLATE_VERSION) return undefined;
  return `Warnung: Diese Fassung stammt aus Vorlage ${templateVersion}, der Server gehört zu Vorlage ${RETELL_TEMPLATE_VERSION}. Sie passen womöglich nicht zusammen. Ist die KI-Annahme noch an: jetzt zuerst ausschalten lassen. Sie bleibt aus, bis Server und Vorlage wieder zusammenpassen; wie, steht in docs/betrieb-notfallplan.md, Fall K. Diesen Befehl nicht noch einmal ausführen: Er geht jedes Mal eine Fassung weiter zurück.`;
}

export async function runRestoreVoiceAgent(
  argv: readonly string[],
  env: Env,
  ports: RestoreVoiceAgentPorts,
  io: RestoreVoiceAgentIo,
): Promise<number> {
  const args = parseRestoreVoiceAgentArgs(argv, {
    PGHOST: env['PGHOST'],
    FLOVU_OPS_CONTEXT: env['FLOVU_OPS_CONTEXT'],
  });
  if (!args.ok) {
    if (args.error === 'remote_host' || args.error === 'invalid_ops_context') {
      io.err(DATABASE_HOST_MESSAGES[args.error]);
      return 1;
    }
    if (args.error === 'invalid_input') {
      io.err(`Ungültige Angabe bei: ${args.fields.map((f) => `--${f}`).join(', ')}`);
    }
    io.err(RESTORE_VOICE_AGENT_USAGE);
    return 2;
  }
  if (isTestEnvironment(env)) {
    io.err(
      'Abbruch: Testumgebung gesetzt (VITEST oder NODE_ENV=test) — der Befehl liefe gegen die Test-Datenbank. Ohne diese Variablen erneut starten.',
    );
    return 1;
  }
  const admin = voiceAdminConfigOf(env);
  if (!admin.ok) {
    io.err(admin.message);
    return 1;
  }
  try {
    ports.assertRuntimeEnv(env);
  } catch (error) {
    io.err(`Abbruch: ${safeFailureSummary(error)}`);
    return 1;
  }
  try {
    await ports.pingRuntime();
  } catch (error) {
    io.err(`Abbruch: Laufzeitrolle erreicht die Datenbank nicht (${safeFailureSummary(error)}).`);
    return 1;
  }

  let result: RestoreVoiceAgentForTenantResult;
  try {
    result = await ports.restore(args.tenantId, admin.config);
  } catch (error) {
    // Riss die Verbindung beim Buchen, kann die frühere Fassung schon gelten; ein zweiter Lauf ginge dann eine weiter.
    io.err(
      `Abbruch: ${safeFailureSummary(error)} – unklar, welche Fassung gilt; sie kann aus einer anderen Vorlage stammen als der Server. Ist die KI-Annahme noch an: jetzt zuerst ausschalten lassen (docs/betrieb-notfallplan.md, Fall K). Nicht gleich noch einmal ausführen: Der Befehl geht jedes Mal eine Fassung weiter zurück. Zum Klären in ruhiger Zeit während der Öffnungszeit, mit angemeldetem Tablet, kurz einschalten, selbst anrufen und wieder ausschalten; die Logzeile voice.call_inbound (tenant_id ${args.tenantId}, decision accept_order) nennt die Fassung (agent_version).`,
    );
    return 1;
  }
  if (!result.ok) {
    io.err(failureLine(result));
    return 1;
  }
  io.out(
    `Restaurant ${args.tenantId}: Der Bestell-Agent läuft wieder mit Version ${result.restored_version} (Vorlage ${result.template_version}); Version ${result.withdrawn_version} ist zurückgenommen.`,
  );
  io.out(
    'Neue Anrufe hören sie sofort; laufende Gespräche enden mit der alten. Von selbst geht jetzt nichts mehr live, auch keine neuen Namen von der Karte, bis pnpm voice:publish-agent mit --replace-restored den Entwurf wieder veröffentlicht.',
  );
  const warning = templateWarning(result.template_version);
  if (warning !== undefined) io.err(warning);
  return 0;
}
