import { ORDER_LIST_LIMIT } from '@fluvo/core';
import { starCloudPrnt, type PrintProvider } from '@fluvo/module-printing';
import type { FastifyInstance } from 'fastify';
import type { ApiDeps } from './deps.js';
import type { ErrorReportPoint } from './error-report/point.js';
import type { KeyConflictWatchConfig } from './key-conflict-watch.js';
import type { LiveLines } from './live-lines.js';
import { nullMailProvider } from './mail/null-mail-provider.js';
import { authRoutes } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { clientErrorRoutes } from './routes/client-errors.js';
import { cloudPrntRoutes } from './routes/cloudprnt.js';
import { invitationRoutes } from './routes/invitations.js';
import { deliveryRoutes } from './routes/delivery.js';
import { healthRoutes } from './routes/health.js';
import { menuRoutes } from './routes/menu.js';
import { DEFAULT_PUBLIC_MENU_IP_THROTTLE, publicMenuRoutes } from './routes/public-menu.js';
import { PUBLIC_SITE_PREFIX, publicSiteRoutes, type SiteOptions } from './routes/public-site.js';
import { orderRoutes } from './routes/orders.js';
import { orderChangedBonRoutes } from './routes/order-changed-bon.js';
import { orderReprintRoutes } from './routes/order-reprint.js';
import { orderReprintDecisionRoutes } from './routes/order-reprint-decision.js';
import { printingStatusRoutes } from './routes/printing-status.js';
import { callbackTicketRoutes } from './routes/callback-tickets.js';
import { liveRoutes } from './routes/live.js';
import { customerRoutes } from './routes/customers.js';
import { privacyRoutes } from './routes/privacy.js';
import { menuItemRoutes } from './routes/menu-items.js';
import { ownerMenuRoutes } from './routes/owner-menu.js';
import { ownerDeliveryZoneRoutes } from './routes/owner-delivery-zones.js';
import { ownerOfferRoutes } from './routes/owner-offers.js';
import { ownerTenantProfileRoutes } from './routes/owner-tenant-profile.js';
import { ownerLargeOrderRoutes } from './routes/owner-large-order.js';
import { ownerWebsiteLimitsRoutes } from './routes/owner-website-limits.js';
import { ownerRetentionRoutes } from './routes/owner-retention.js';
import { aiIntakeRoutes } from './routes/ai-intake.js';
import { ownerTransferPhoneRoutes } from './routes/owner-transfer-phone.js';
import { incompleteOrderRoutes } from './routes/incomplete-orders.js';
import { ownerLogRoutes } from './routes/owner-log.js';
import { ownerOpeningHoursRoutes } from './routes/owner-opening-hours.js';
import { sessionRoutes } from './routes/session.js';
import { signOfLifeRoutes } from './routes/sign-of-life.js';
import { staffAdminRoutes } from './routes/staff-admin.js';
import {
  DEFAULT_VOICE_ESCALATION_THROTTLE,
  DEFAULT_VOICE_IP_THROTTLE,
  DEFAULT_VOICE_TENANT_THROTTLE,
  voiceRetellRoutes,
  type VoiceOptions,
  type VoiceRetellRoutesOptions,
} from './routes/voice-retell.js';
import type { BeforeAccessCheck } from './staff-access/before-access-check.js';
import {
  authRoutesOptions,
  sessionRoutesOptions,
  type StaffAccessWiring,
} from './staff-access/wiring.js';
import {
  DEFAULT_CLOUDPRNT_CONFIRM_DEVICE_THROTTLE,
  DEFAULT_CLOUDPRNT_CONFIRM_IP_THROTTLE,
  DEFAULT_CLOUDPRNT_DEVICE_THROTTLE,
  DEFAULT_CLOUDPRNT_IP_THROTTLE,
  DEFAULT_CLOUDPRNT_REJECTED_PAIR_THROTTLE,
  DEFAULT_CLOUDPRNT_REJECTED_THROTTLE,
  DEFAULT_SITE_PREVIEW_GUEST_THROTTLE,
  DEFAULT_SITE_REJECTED_KEY_THROTTLE,
  type ApiThrottles,
  type ThrottleOptions,
} from './throttle-defaults.js';

// Die Wege der Restaurants und ihrer Geraete unter `/api`. Welcher Weg sich welche Drossel teilt, steht hier; die
// Betreiber-Wege haengt `app.ts` ein.

export interface ApiRoutesOptions extends ThrottleOptions {
  // Adapter des Druckers (Regel 10). Ohne Angabe Star CloudPRNT.
  readonly printProvider?: PrintProvider;
  // Pflege-Hinweise je Tenant und Leseweg (Karte, Orte), je einmal geloggt. Ohne Angabe 200.
  readonly maintenanceNotesPerTenant?: number;
  // Ab wann ein wiederkehrender Schluessel-Konflikt der Angebotspflege gemeldet wird; ohne Angabe der Standard der Route.
  readonly offerKeyConflictWatch?: KeyConflictWatchConfig;
  // Obergrenze der Bestelllisten. Ohne Angabe gilt die des Kerns.
  readonly orderListLimit?: number;
  // Eingaenge der Telefon-KI von Retell; ohne Angabe abgeschaltet (404).
  readonly voice?: VoiceOptions;
  // Bereich der Website mit Dienst-Schluessel; ohne Angabe oder ohne Schluessel abgeschaltet (404).
  readonly site?: SiteOptions;
}

// Pflege-Hinweise der Karte je Tenant: genug fuer jede gepflegte Karte, gedeckelt gegen eine Flut.
const DEFAULT_MAINTENANCE_NOTES_PER_TENANT = 200;

// Standards der Eingaenge von Retell und ihre Begruendung stehen bei der Route (`routes/voice-retell.ts`).
function voiceRoutesOptions(options: ApiRoutesOptions, deps: ApiDeps): VoiceRetellRoutesOptions {
  return {
    deps,
    voice: options.voice,
    ipThrottle: options.voiceIpThrottle ?? DEFAULT_VOICE_IP_THROTTLE,
    tenantThrottle: options.voiceTenantThrottle ?? DEFAULT_VOICE_TENANT_THROTTLE,
    escalationThrottle: options.voiceEscalationThrottle ?? DEFAULT_VOICE_ESCALATION_THROTTLE,
  };
}

// Wünsche an den Drucker von Hand (Nachdruck, geänderter Bon, Wahl aus dem Pflicht-Hinweis), je mit eigener Drossel.
function registerBonRequestRoutes(
  api: FastifyInstance,
  deps: ApiDeps,
  throttles: ApiThrottles['writeThrottles'],
): void {
  api.register(orderReprintRoutes, { deps, throttle: throttles.reprintThrottle });
  api.register(orderChangedBonRoutes, { deps, throttle: throttles.changedBonThrottle });
  api.register(orderReprintDecisionRoutes, { deps, throttle: throttles.reprintDecisionThrottle });
}

export interface ApiRoutesContext {
  readonly deps: ApiDeps;
  readonly throttles: ApiThrottles;
  readonly errorReport: ErrorReportPoint;
  readonly liveLines: LiveLines;
  readonly allowedOrigins: ReadonlySet<string>;
  // Zugriff des Betreibers auf einen Betrieb; ohne Angabe aus.
  readonly staffAccess: StaffAccessWiring | undefined;
  readonly beforeAccessCheck: BeforeAccessCheck | undefined;
}

export function registerApiRoutes(
  api: FastifyInstance,
  options: ApiRoutesOptions,
  context: ApiRoutesContext,
): void {
  const { deps, throttles, errorReport, staffAccess, beforeAccessCheck } = context;
  // Oeffentliche Lesewege ohne Sitzung, je mit eigener Bremse je Quell-IP: die Erreichbarkeitspruefung des Tablets und
  // die Karte der Website (ADR 0078); dort folgt das Restaurant nur aus dem mitgegebenen Rechnernamen.
  api.register(healthRoutes, { deps, throttle: throttles.healthThrottle });
  api.register(publicMenuRoutes, {
    deps,
    ipThrottle: options.publicMenuIpThrottle ?? DEFAULT_PUBLIC_MENU_IP_THROTTLE,
    notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
  });
  // Vorschau und Bestellen der Website, hinter dem Dienst-Schluessel (ADR 0081).
  api.register(publicSiteRoutes, {
    prefix: PUBLIC_SITE_PREFIX,
    deps,
    site: options.site,
    rejectedKeyThrottle: options.siteRejectedKeyThrottle ?? DEFAULT_SITE_REJECTED_KEY_THROTTLE,
    previewThrottle: options.sitePreviewGuestThrottle ?? DEFAULT_SITE_PREVIEW_GUEST_THROTTLE,
  });
  const signIn = {
    deps,
    throttle: throttles.throttle,
    throttleByIp: throttles.throttleSignInByIp,
  };
  api.register(authRoutes, authRoutesOptions(signIn, staffAccess, beforeAccessCheck));
  api.register(sessionRoutes, sessionRoutesOptions(api, deps, staffAccess));
  api.register(clientErrorRoutes, {
    deps,
    throttle: throttles.clientErrorThrottle,
    point: errorReport,
  });
  api.register(invitationRoutes, {
    ...signIn,
    mail: deps.mail ?? nullMailProvider,
    rejectedOperatorKeys: throttles.rejectedOperatorKeys,
    rejectedOperatorKeyWarning: throttles.rejectedOperatorKeyWarning,
  });
  api.register(orderRoutes, {
    deps,
    listLimit: options.orderListLimit ?? ORDER_LIST_LIMIT,
    searchThrottle: throttles.searchThrottle,
    previewThrottle: throttles.previewThrottle,
    outageSnapshotThrottle: throttles.outageSnapshotThrottle,
    amendThrottle: throttles.writeThrottles.amendThrottle,
    noteThrottle: throttles.writeThrottles.noteThrottle,
    readThrottle: throttles.orderReadThrottle,
  });
  registerBonRequestRoutes(api, deps, throttles.writeThrottles);
  // Druckzustand: dieselbe Drossel-Instanz wie die Lesewege der Uebersicht, ein Budget je Geraet.
  api.register(printingStatusRoutes, { deps, throttle: throttles.orderReadThrottle });
  api.register(callbackTicketRoutes, { deps, throttle: throttles.orderReadThrottle });
  api.register(liveRoutes, {
    deps,
    throttle: throttles.orderReadThrottle,
    lines: context.liveLines,
    allowedOrigins: context.allowedOrigins,
  });
  api.register(signOfLifeRoutes, { deps, throttle: throttles.signOfLifeThrottle });
  api.register(customerRoutes, { deps, searchThrottle: throttles.customerSearchThrottle });
  api.register(privacyRoutes, { deps, throttle: throttles.privacyThrottle });
  // Schicht- und Abschluss-Routen (routes/shifts.ts, routes/settlements.ts) sind stillgelegt
  // (ADR 0033, fluvo kassiert nicht) und bewusst nicht registriert; Rueckkehr = hier wieder
  // registrieren.
  api.register(deliveryRoutes, {
    deps,
    searchThrottle: throttles.streetSearchThrottle,
    masterDataThrottle: throttles.masterDataThrottle,
    notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
  });
  api.register(menuRoutes, {
    deps,
    searchThrottle: throttles.menuSearchThrottle,
    masterDataThrottle: throttles.masterDataThrottle,
    notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
  });
  api.register(ownerMenuRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(menuItemRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  // Lieferzonen teilen sich die Drossel der Pflege mit der Karte: ein Budget je Geraet fuer alles Pflegen.
  api.register(ownerDeliveryZoneRoutes, {
    deps,
    throttle: throttles.ownerMenuThrottle,
    notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
  });
  api.register(ownerOfferRoutes, {
    deps,
    throttle: throttles.ownerMenuThrottle,
    notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
    ...(options.offerKeyConflictWatch === undefined
      ? {}
      : { keyConflictWatch: options.offerKeyConflictWatch }),
  });
  api.register(ownerOpeningHoursRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(ownerTenantProfileRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(ownerRetentionRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  // Der Schalter der KI-Annahme hat eigene Toepfe, getrennt von der Pflege: einen fuer Lesen und Einschalten,
  // einen nur fuer das Ausschalten, damit nichts anderes den Notausschalter aussperrt.
  api.register(aiIntakeRoutes, { deps, ...throttles.aiIntakeThrottles });
  api.register(ownerTransferPhoneRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(ownerLargeOrderRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(ownerWebsiteLimitsRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(incompleteOrderRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(ownerLogRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(businessDayRoutes, { deps });
  api.register(staffAdminRoutes, { deps, throttle: throttles.ownerMenuThrottle });
  api.register(cloudPrntRoutes, {
    deps,
    provider: options.printProvider ?? starCloudPrnt,
    ipThrottle: options.cloudPrntIpThrottle ?? DEFAULT_CLOUDPRNT_IP_THROTTLE,
    confirmIpThrottle: options.cloudPrntConfirmIpThrottle ?? DEFAULT_CLOUDPRNT_CONFIRM_IP_THROTTLE,
    rejectedPairThrottle:
      options.cloudPrntRejectedPairThrottle ?? DEFAULT_CLOUDPRNT_REJECTED_PAIR_THROTTLE,
    rejectedThrottle: options.cloudPrntRejectedThrottle ?? DEFAULT_CLOUDPRNT_REJECTED_THROTTLE,
    deviceThrottle: options.cloudPrntDeviceThrottle ?? DEFAULT_CLOUDPRNT_DEVICE_THROTTLE,
    confirmDeviceThrottle:
      options.cloudPrntConfirmDeviceThrottle ?? DEFAULT_CLOUDPRNT_CONFIRM_DEVICE_THROTTLE,
  });
  api.register(voiceRetellRoutes, voiceRoutesOptions(options, deps));
}
