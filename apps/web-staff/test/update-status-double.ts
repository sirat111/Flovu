import type { UpdateStatus } from '../src/pwa/app-update';

// Stand einer neuen App-Fassung, von Hand gesetzt.
export interface UpdateStatusState {
  readonly waitingWhileBusy: boolean;
  readonly reloadSoon: boolean;
  readonly announcesReload: boolean;
  readonly stuck: boolean;
}

const NOTHING: UpdateStatusState = {
  waitingWhileBusy: false,
  reloadSoon: false,
  announcesReload: false,
  stuck: false,
};

export function fakeUpdateStatus(
  initial: Partial<UpdateStatusState> = {},
): UpdateStatus & { set(next: Partial<UpdateStatusState>): void } {
  let state: UpdateStatusState = { ...NOTHING, ...initial };
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    waitingWhileBusy: () => state.waitingWhileBusy,
    reloadSoon: () => state.reloadSoon,
    announcesReload: () => state.announcesReload,
    stuck: () => state.stuck,
    set: (next) => {
      state = { ...state, ...next };
      for (const listener of [...listeners]) listener();
    },
  };
}
