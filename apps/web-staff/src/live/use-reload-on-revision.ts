import { useCallback, useEffect, useState } from 'react';

// Lädt nach, sobald der Server eine andere Kennung nennt (ADR 0076). Auch die erste zählt, wenn beim Einhängen noch
// keine bekannt war: Liste und Stand werden gleichzeitig gefragt; kam die Änderung dazwischen, steht sie in der Kennung,
// aber nicht in der Liste. War die Kennung schon bekannt, ist die Liste jünger als sie.
//
// Eine Kennung gilt erst als geladen, wenn das Laden geglückt ist. Scheitert es, folgt von selbst ein neuer Versuch:
// mit wachsendem Abstand bis zur Obergrenze, nach einer Bremse (429) frühestens nach der Wartezeit des Servers. Nie
// laufen zwei Wiederholungen zugleich. Eine neuere Kennung beginnt sofort und von vorn, auch wenn noch ein Abruf läuft:
// Der kann den Stand davor bringen, sein Ausgang zählt dann nicht mehr. Solange `blocked` gilt (keine Verbindung, Seite
// nicht zu sehen), ruht alles; ein inzwischen fälliger Versuch folgt gleich danach.

// Abstand nach dem ersten, zweiten, dritten Fehlschlag; danach bleibt es beim letzten. Kurz genug, dass eine neue
// Bestellung nach der Rückkehr des Servers in weniger als 30 Sekunden dasteht, lang genug, dass ein Tablet einen
// gestörten Server nicht bedrängt.
export const RELOAD_RETRY_MS = [2_000, 4_000, 8_000, 15_000] as const;
export const RELOAD_RETRY_MAX_MS = 15_000;

export function retryDelayMs(failures: number, retryAfterSeconds?: number): number {
  const step = RELOAD_RETRY_MS[Math.max(0, failures - 1)] ?? RELOAD_RETRY_MAX_MS;
  return Math.max(step, (retryAfterSeconds ?? 0) * 1_000);
}

export type ReloadOutcome =
  | { readonly status: 'loaded' }
  // `retryAfterSeconds`: Wartezeit, die der Server genannt hat.
  | { readonly status: 'failed'; readonly retryAfterSeconds?: number | undefined }
  // Ein anderer Abruf kam dazwischen; wie der ausging, weiß dieser nicht.
  | { readonly status: 'skipped' }
  // Die Anmeldung ist vorbei: kein weiterer Versuch.
  | { readonly status: 'stopped' };

// `retry` ist bei einer Wiederholung wahr. Wirft vertragsgemäß nicht.
export type Reload = (retry: boolean) => Promise<ReloadOutcome>;

const FAILED: ReloadOutcome = { status: 'failed' };

interface Reloader {
  // Der Stand von außen: die Kennung des Servers und ob gerade geladen werden darf.
  update(revision: string | null, blocked: boolean): void;
  noteLoaded(revision: string | null): void;
  // Das Laden der jetzigen Zeichnung.
  setReload(reload: Reload): void;
  mount(): void;
  unmount(): void;
}

// Die Steuerung ohne React: was geladen ist, was gewollt ist, wann der nächste Versuch kommt.
function createReloader(
  first: string | null,
  firstReload: Reload,
  loadedAtMount: boolean,
): Reloader {
  let reload = firstReload;
  let wanted = first;
  let loaded = loadedAtMount ? first : null;
  // Die Kennung, für die zuletzt ein Versuch begann.
  let tried = loaded;
  let blocked = false;
  // Zähler der Versuche; nur der Ausgang des jüngsten zählt.
  let run = 0;
  let running = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Der Abstand ist um, der Versuch wartet nur noch auf das Ende der Sperre.
  let due = false;
  let stopped = false;
  let mounted = false;

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    due = false;
  };
  const waitAndRetry = (ms: number) => {
    timer = setTimeout(() => {
      timer = null;
      if (wanted === loaded) return;
      if (blocked) due = true;
      else attempt(true);
    }, ms);
  };
  const settle = (outcome: ReloadOutcome, target: string | null) => {
    running = false;
    switch (outcome.status) {
      case 'loaded':
        loaded = target;
        failures = 0;
        return;
      case 'stopped':
        stopped = true;
        return;
      case 'skipped':
        // Hat der andere Abruf die Kennung geladen, kam das schon über `noteLoaded`.
        if (wanted !== loaded) waitAndRetry(retryDelayMs(Math.max(1, failures)));
        return;
      case 'failed':
        failures += 1;
        waitAndRetry(retryDelayMs(failures, outcome.retryAfterSeconds));
    }
  };
  function attempt(retry: boolean): void {
    if (stopped || !mounted) return;
    clearTimer();
    run += 1;
    const mine = run;
    const target = wanted;
    tried = target;
    running = true;
    const done = (outcome: ReloadOutcome) => {
      if (mine === run && mounted) settle(outcome, target);
    };
    let pending: Promise<ReloadOutcome>;
    try {
      pending = reload(retry);
    } catch {
      pending = Promise.resolve(FAILED);
    }
    pending.then(done, () => done(FAILED));
  }

  return {
    update(revision, nowBlocked) {
      wanted = revision;
      blocked = nowBlocked;
      if (revision === null || revision === loaded) {
        clearTimer();
        return;
      }
      if (blocked) return;
      if (revision !== tried) {
        failures = 0;
        attempt(false);
      } else if (due && !running) {
        attempt(true);
      }
    },
    noteLoaded(revision) {
      if (revision === null || revision !== wanted) return;
      loaded = revision;
      tried = revision;
      failures = 0;
      clearTimer();
    },
    setReload(next) {
      reload = next;
    },
    mount() {
      mounted = true;
    },
    unmount() {
      mounted = false;
      run += 1;
      running = false;
      // Ein abgebrochener Versuch zählt nicht als begonnen.
      tried = loaded;
      clearTimer();
    },
  };
}

export interface ReloadOptions {
  readonly blocked?: boolean | undefined;
  // `false`: Eine beim Einhängen schon bekannte Kennung gilt erst als geladen, wenn der erste Abruf geglückt ist. Der
  // Aufrufer startet ihn selbst und reicht ihn bei `reload` durch, statt einen zweiten zu beginnen.
  readonly loadedAtMount?: boolean | undefined;
}

export interface RevisionReload {
  // Ein Abruf aus anderem Anlass ist geglückt; `revision` ist die Kennung, die bei seinem Beginn bekannt war.
  readonly noteLoaded: (revision: string | null) => void;
}

export function useReloadOnRevision(
  revision: string | null,
  reload: Reload,
  { blocked = false, loadedAtMount = true }: ReloadOptions = {},
): RevisionReload {
  const [reloader] = useState(() => createReloader(revision, reload, loadedAtMount));
  useEffect(() => {
    reloader.setReload(reload);
  });
  useEffect(() => {
    reloader.mount();
    return () => reloader.unmount();
  }, [reloader]);
  useEffect(() => {
    reloader.update(revision, blocked);
  }, [reloader, revision, blocked]);
  const noteLoaded = useCallback(
    (loaded: string | null) => reloader.noteLoaded(loaded),
    [reloader],
  );
  return { noteLoaded };
}
