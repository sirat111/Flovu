import { describe, expect, it, vi } from 'vitest';
import type { LiveSetup } from '../live/live-setup';
import { fakeLiveApi, fakeStreams, fakeTone } from '../live/live.test-support';
import type { SnapshotStorage } from '../outage/snapshot-store';
import { fakeUpdateStatus } from '../../test/update-status-double';
import { planStart, type StartDevices } from './start-plan';

// Was die App beim Start auf dem Rechner einrichtet (ADR 0075): Ablage für den Ausfall, Service Worker samt
// Fassungsübernahme, gespeichertes Thema, den Fehler-Meldeweg und die Live-Meldung (ADR 0076). Liegt der Merker des
// Betreiber-Zugriffs vor, geschieht davon nichts — der Betreiber hinterlässt auf dem Rechner keinen Stand eines
// Restaurants, der Meldeweg bekäme ohnehin 403, und im Zugriff klingelt nichts und steht keine Leitung offen. Die
// Einrichtungen werden hereingereicht.

const STORAGE: SnapshotStorage = {
  read: async () => undefined,
  write: async () => undefined,
  remove: async () => undefined,
};

const UPDATE = fakeUpdateStatus();

const LIVE: LiveSetup = {
  api: fakeLiveApi().api,
  openStream: fakeStreams().open,
  tone: fakeTone().player,
  wakeLock: null,
  random: () => 0,
};

function devices(cookie: string) {
  const spies = {
    installErrorReporter: vi.fn<StartDevices['installErrorReporter']>(),
    applyStoredTheme: vi.fn<StartDevices['applyStoredTheme']>(),
    startAppUpdate: vi.fn<StartDevices['startAppUpdate']>(() => UPDATE),
    createSnapshotStorage: vi.fn<StartDevices['createSnapshotStorage']>(() => STORAGE),
    createLive: vi.fn<StartDevices['createLive']>(() => LIVE),
  };
  return { spies, devices: { cookie, ...spies } satisfies StartDevices };
}

describe('planStart', () => {
  it('richtet ohne Merker alles ein wie bisher', () => {
    const { spies, devices: given } = devices('theme=x');

    const plan = planStart(given);

    expect(plan).toEqual({
      staffAccessMark: false,
      snapshotStorage: STORAGE,
      updateStatus: UPDATE,
      live: LIVE,
    });
    expect(spies.installErrorReporter).toHaveBeenCalledTimes(1);
    expect(spies.applyStoredTheme).toHaveBeenCalledTimes(1);
    expect(spies.startAppUpdate).toHaveBeenCalledTimes(1);
    expect(spies.createSnapshotStorage).toHaveBeenCalledTimes(1);
    expect(spies.createLive).toHaveBeenCalledTimes(1);
  });

  it('richtet mit dem Merker nichts auf dem Rechner ein', () => {
    const { spies, devices: given } = devices('a=b; __Host-flovu_staff_access_mark=1');

    const plan = planStart(given);

    expect(plan).toEqual({
      staffAccessMark: true,
      snapshotStorage: null,
      updateStatus: null,
      live: null,
    });
    expect(spies.installErrorReporter).not.toHaveBeenCalled();
    expect(spies.applyStoredTheme).not.toHaveBeenCalled();
    expect(spies.startAppUpdate).not.toHaveBeenCalled();
    expect(spies.createSnapshotStorage).not.toHaveBeenCalled();
    expect(spies.createLive).not.toHaveBeenCalled();
  });
});
