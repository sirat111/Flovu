import { createContext, useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import type { UpdateStatus } from './app-update';
import { APP_VERSION } from './app-version';

// Die aktive Fassung, dezent in der Leiste (Q63: nur sie belegt, was die App wirklich zeigt), und daneben, wie
// es um eine neue Fassung steht: Sie wartet auf das Ende offener Arbeit, die App lädt gleich neu, oder die
// Übernahme klemmt. Sichtbar hier ohne Ansage: Niemand muss deshalb etwas tun, und ein Vorleser soll mitten in
// der Annahme nicht darüber stolpern. Nur die Ankündigung des Neuladens wird höflich angesagt, in der Region
// des jeweiligen Bildschirms (`useReloadAnnouncement`). Die Bildschirme vor der Hülle haben keine Leiste; dort
// steht der Stand allein (`LooseUpdateNote`), nur wenn es etwas zu sagen gibt.

export const UpdateStatusContext = createContext<UpdateStatus | null>(null);

export const RELOAD_SOON_TEXT = 'Die App lädt gleich neu.';
const WAITING_TEXT = 'Neue Fassung wartet, bis nichts mehr offen ist.';
const STUCK_TEXT = 'Aktualisierung klemmt, bitte melden.';

const noSubscription = () => () => undefined;
const never = () => false;

function useUpdateFlag(read: (status: UpdateStatus) => () => boolean): boolean {
  const status = useContext(UpdateStatusContext);
  return useSyncExternalStore(
    status?.subscribe ?? noSubscription,
    status === null ? never : read(status),
  );
}

export function useUpdateNotes() {
  const waiting = useUpdateFlag((status) => status.waitingWhileBusy);
  const reloadSoon = useUpdateFlag((status) => status.reloadSoon);
  const stuck = useUpdateFlag((status) => status.stuck);
  return { waiting, reloadSoon, stuck, any: waiting || reloadSoon || stuck };
}

function classOf(stuck: boolean, extra = ''): string {
  return `nav__version${stuck ? ' nav__version--stuck' : ''}${extra}`;
}

function UpdateNotes({ waiting, reloadSoon, stuck }: ReturnType<typeof useUpdateNotes>) {
  return (
    <>
      {stuck ? <b>{STUCK_TEXT}</b> : null}
      {waiting ? <span>{WAITING_TEXT}</span> : null}
      {reloadSoon ? <span>{RELOAD_SOON_TEXT}</span> : null}
    </>
  );
}

export function AppVersionNote() {
  const notes = useUpdateNotes();
  return (
    <p className={classOf(notes.stuck)}>
      <UpdateNotes {...notes} />
      <span>Fassung {APP_VERSION}</span>
    </p>
  );
}

export function LooseUpdateNote() {
  const notes = useUpdateNotes();
  if (!notes.any) return null;
  return (
    <p className={classOf(notes.stuck, ' nav__version--alone')}>
      <UpdateNotes {...notes} />
    </p>
  );
}

// Sagt die Ankündigung einmal an, wenn sie neu gilt. Gilt sie schon beim Einhängen, hat sie der vorige
// Bildschirm gesagt: ein Wechsel des Bildschirms wiederholt nichts.
export function useReloadAnnouncement(speak: (text: string) => void): void {
  const announcing = useUpdateFlag((status) => status.announcesReload);
  const seenRef = useRef(announcing);
  useEffect(() => {
    if (announcing && !seenRef.current) speak(RELOAD_SOON_TEXT);
    seenRef.current = announcing;
  }, [announcing, speak]);
}
