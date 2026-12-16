import { createEventRegistry, type EventRegistry } from '@fluvo/core';
import {
  PRINTING_MODULE_KEY,
  registerPrintingModule,
  type FirstBonSkip,
  type PrintingModuleOptions,
} from '@fluvo/module-printing';
import {
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceModuleOptions,
} from '@fluvo/module-voice';
import { NO_ROUTE, type ServerErrorKind } from '@fluvo/schemas';
import type { ErrorReportPoint } from './error-report/point.js';

export interface ModuleRegistryOptions {
  // Meldeweg (ADR 0060) für das, was ein Modul nicht still entfallen lassen darf.
  readonly report?: Pick<ErrorReportPoint, 'server'>;
  // Uhr des Servers für Entscheidungen der Module, die an der Zeit hängen; ohne Angabe die Systemzeit.
  readonly now?: () => Date;
  // Einstellungen des Moduls `printing`: welche Restaurants der Takt des Notdrucks durchgeht, ohne Angabe alle.
  readonly printing?: Pick<PrintingModuleOptions, 'listTenants'>;
  // Einstellungen des Moduls `voice`; ohne `sync` gibt es keinen Abgleich-Takt.
  readonly voice?: VoiceModuleOptions;
}

// Die eine Stelle, die Fachmodule am Verteiler anmeldet (ADR 0056 Punkt 4, `apps/api` als
// Verdrahtungsstelle). Je Aufruf ein frisches Verzeichnis, damit zwei Apps nie Handler teilen.
export function createModuleRegistry(options: ModuleRegistryOptions = {}): EventRegistry {
  const registry = createEventRegistry();
  const { report, now } = options;
  // Nur Kennungen und der feste Grund, wie bei einem nicht druckbaren Auftrag.
  const reportAs = (kind: ServerErrorKind) => (skip: FirstBonSkip) =>
    report?.server(kind, null, {
      route: NO_ROUTE,
      tenantId: skip.tenantId,
      orderId: skip.orderId,
      eventId: skip.eventId,
      module: PRINTING_MODULE_KEY,
      errorType: skip.reason,
    });
  registry.module(PRINTING_MODULE_KEY, (ctx) =>
    registerPrintingModule(ctx, {
      onChangedBonSkipped: reportAs('server.print_changed_bon_skipped'),
      onReprintSkipped: reportAs('server.print_reprint_skipped'),
      onFirstBonSkipped: reportAs('server.print_first_bon_skipped'),
      onUnacknowledgedBonSkipped: reportAs('server.print_unacknowledged_skipped'),
      ...(now === undefined ? {} : { now }),
      ...options.printing,
    }),
  );
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, options.voice ?? {});
  });
  return registry;
}
