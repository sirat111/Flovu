import { describe, expect, it } from 'vitest';
// Zugangs-Test: `@fluvo/db` gibt `withTenant` als einzigen Weg zu Tabellen heraus
// (Skill fluvo-multi-tenant) und reicht **keinen rohen Pool / kein db-Handle** nach aussen.
// Benannte Ausnahmen ohne Tenant-Kontext: die Auth-Resolver (Token → Tenant), `pingDatabase`
// (Erreichbarkeitsprüfung ohne Tabelle) und der Scan des Verteilers (`listTenantsWithPendingDispatch`,
// nur Tenant-Kennungen mit offener Outbox-Arbeit, ADR 0056), der Rundblick der Loeschfrist-Durchsicht
// (`listTenantsForRetention`, nur Tenant-Kennungen, ADR 0066, dazu derselbe Rundblick als `listTenantIds`), der Ausweis eines Druckers
// (`resolvePrinterByCredentials`, Geraete-ID und Token → Tenant) und die Zuordnung eines Auftritts
// (`resolveTenantByHost`, aufgerufener Rechnername → Tenant, ADR 0078). Jeder weitere Export muss hier bewusst eingetragen werden.
// Unit-Test (kein Netz): er prueft nur die oeffentliche Oberflaeche des Pakets.
import { withTenant } from '@fluvo/db';
import * as dbModule from '@fluvo/db';

const ALLOWED_EXPORTS = [
  'appendOrderEvent',
  'assertDatabaseEnv',
  'canonicalOrderId',
  // Startprüfung: Datenbank erreichbar und alle Migrationen angewandt; liest nur das Ledger, keine
  // Mandantendaten.
  'checkDatabaseReady',
  // Live-Meldung (ADR 0076): die lauschende Verbindung ausserhalb des Pools. Sie liest keine Tabelle, gibt nur „es hat sich
  // etwas geaendert“ je Restaurant weiter und reicht die Verbindung nicht heraus.
  'createTenantSignals',
  'findSessionByToken',
  'hashAuthToken',
  // Reine Fehlererkennung wie `pgError`, ohne Zugriff auf Tabellen.
  'isDatabaseError',
  // Reine Fehlererkennung wie `pgError`: abgelaufene Sperrfrist (SQLSTATE 55P03) oder dazu eine Verklemmung (40P01).
  'isLockConflict',
  'isLockTimeout',
  // Neutraler Rundblick ueber dieselbe Freigabe: nur die Kennungen aller Restaurants (Waechter-Takt des Drucks).
  'listTenantIds',
  // Rundblick der Loeschfrist-Durchsicht: nur die Kennungen aller Restaurants (ADR 0066 Abschnitt 6).
  'listTenantsForRetention',
  // Rundblicke der Nachkontrolle der Telefon-KI: nur die Kennungen der Restaurants mit fälligem Abgleich der Anrufe
  // (Migration 0062) bzw. fälligem Drift-Abgleich (über die Freigabe des Abgleich-Takts).
  'listTenantsWithDueVoiceCallAudit',
  'listTenantsWithDueVoiceDrift',
  // Rundblick des Abgleich-Takts der Telefon-KI: nur die Kennungen der Restaurants mit fälligem Abgleich (ADR 0068).
  'listTenantsWithDueVoiceSync',
  'listTenantsWithPendingDispatch',
  // Das Signal dazu, nur innerhalb von `withTenant`: Nutzlast ist allein die Kennung aus dem Tenant-Kontext.
  'notifyTenantChanged',
  'pgError',
  'pingDatabase',
  // Liest die aktiven Agenten je Rolle samt veröffentlichter Version nur innerhalb einer `withTenant`-Transaktion (gebunden an
  // `app.tenant_id`), für die Entscheidung vor dem Abheben (ADR 0067 §4a); kein Zugang ohne Tenant.
  'readLiveVoiceAgents',
  'resolveDeviceByToken',
  'resolveInvitationByToken',
  'resolvePrinterByCredentials',
  'resolveSession',
  // Zuordnung eines Auftritts ueber den aufgerufenen Rechnernamen (ADR 0078 Punkt 2): nur die Kennung des Restaurants.
  'resolveTenantByHost',
  // Zuordnung eines Anrufs ueber die Agent-ID des Anbieters (Migration 0050): nur die Kennung des Restaurants.
  'resolveVoiceAgent',
  'setDatabaseErrorLog',
  'sql',
  'withTenant',
];

describe('@fluvo/db public surface', () => {
  it('exports withTenant as the single entry to the database', () => {
    expect(typeof withTenant).toBe('function');
  });

  it('does not export a raw pool or db handle', () => {
    const surface = dbModule as Record<string, unknown>;
    expect(surface['pool']).toBeUndefined();
    expect(surface['db']).toBeUndefined();
    expect(surface['Pool']).toBeUndefined();
  });

  it('exports exactly the allowed names', () => {
    expect(Object.keys(dbModule).sort()).toEqual(ALLOWED_EXPORTS);
  });
});
