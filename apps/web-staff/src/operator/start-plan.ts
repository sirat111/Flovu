import type { LiveSetup } from '../live/live-setup';
import type { SnapshotStorage } from '../outage/snapshot-store';
import type { UpdateStatus } from '../pwa/app-update';
import { hasStaffAccessMark } from './access-mark';

// Was die App beim Start auf dem Rechner einrichtet. Im Betreiber-Zugriff (ADR 0075, erkannt am Merker) nichts davon:
// keine Ablage für den Ausfall, kein Service Worker, kein gespeichertes Thema, kein Fehler-Meldeweg, der ohnehin
// abgewiesen würde (403), und keine Live-Meldung (ADR 0076): Im Zugriff klingelt nichts und steht keine Leitung offen.
// Die Einrichtungen kommen herein, damit `main.tsx` nur verdrahtet und Tests sie zählen.

export interface StartDevices {
  readonly cookie: string;
  readonly installErrorReporter: () => void;
  readonly applyStoredTheme: () => void;
  readonly startAppUpdate: () => UpdateStatus | null;
  readonly createSnapshotStorage: () => SnapshotStorage;
  readonly createLive: () => LiveSetup;
}

export interface StartPlan {
  readonly staffAccessMark: boolean;
  readonly snapshotStorage: SnapshotStorage | null;
  readonly updateStatus: UpdateStatus | null;
  readonly live: LiveSetup | null;
}

export function planStart(devices: StartDevices): StartPlan {
  if (hasStaffAccessMark(devices.cookie)) {
    return { staffAccessMark: true, snapshotStorage: null, updateStatus: null, live: null };
  }
  devices.installErrorReporter();
  devices.applyStoredTheme();
  return {
    staffAccessMark: false,
    snapshotStorage: devices.createSnapshotStorage(),
    updateStatus: devices.startAppUpdate(),
    live: devices.createLive(),
  };
}
