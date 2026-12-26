import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Was gerade getippt und noch nicht gespeichert ist, über alle Formulare der Seite. Gemerkt wird nur, dass etwas
// geändert ist und wie ein Speichern ausging, nie was: Die Eingabe selbst bleibt im Formular und geht mit ihm (ADR 0071).

// `unclear`: Niemand weiß, ob der Server es angenommen hat, etwa weil das Speichern noch läuft.
export type InputFate = 'none' | 'saved' | RefusedFate;
export type RefusedFate = 'lost' | 'unclear';

interface Part {
  // Etwas ist geändert und ginge beim Weggehen verloren.
  readonly typed: boolean;
  // Was damit wäre, wenn die Sitzung jetzt endet.
  readonly fate: InputFate;
}

// Was auf der Seite steht und mit ihr verschwindet: Formulare und Meldungen über ein gescheitertes Speichern.
const parts = new Set<() => Part>();

interface Save {
  outcome: Exclude<InputFate, 'none'>;
}
const running = new Set<Save>();
const afterSave = new Set<() => void>();

export function combined(fates: readonly InputFate[]): InputFate {
  const lost = fates.includes('lost');
  const saved = fates.includes('saved');
  // Teils gespeichert, teils nicht: Ein Satz kann nicht sagen, was davon. Nachsehen stimmt für beides.
  if (fates.includes('unclear') || (lost && saved)) return 'unclear';
  if (lost) return 'lost';
  return saved ? 'saved' : 'none';
}

// Wer jetzt weggeht, verlöre Getipptes. Ist es schon unterwegs, zählt es nicht: Gespeichert wird auch ohne die Seite.
export function hasUnsavedInput(): boolean {
  return [...parts].some((read) => read().typed);
}

// Die Rückgabe sagt jederzeit, was aus den Speichervorgängen wurde, die jetzt laufen.
export function watchSaves(): () => InputFate {
  const saves = [...running];
  return () => combined(saves.map(({ outcome }) => outcome));
}

// Dazu alles, was jetzt auf der Seite steht. Zu lesen, bevor sie verschwindet.
export function watchInput(): () => InputFate {
  const standing = [...parts].map((read) => read().fate);
  const saves = watchSaves();
  return () => combined([...standing, saves()]);
}

// `read` antwortet mit dem gezeichneten Stand.
export function usePart(read: () => Part): void {
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  }, [read]);
  useLayoutEffect(() => {
    const part = (): Part => latest.current();
    parts.add(part);
    return () => {
      parts.delete(part);
    };
  }, []);
}

// Neu laden oder Fenster schließen: Da kann nur der Browser fragen. Er tut es auch, solange ein Speichern läuft, gleich ob
// das Formular noch dasteht: Das Schließen bräche die Anfrage ab.
export function useBrowserQuestion(): void {
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent): void => {
      if (hasUnsavedInput() || running.size > 0) event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);
}

// Alle Versuche, dasselbe Formular zu speichern. War der Ausgang einmal unklar, bleibt er es, auch wenn der nächste Versuch
// abgewiesen wird: Der erste kann trotzdem angekommen sein.
export interface Attempts {
  doubtful: boolean;
}

export function useAttempts(): Attempts {
  const [attempts] = useState<Attempts>(() => ({ doubtful: false }));
  return attempts;
}

// Was mit einer Eingabe ist, die gerade nicht angenommen wurde.
export function refusedFate({ doubtful }: Attempts): RefusedFate {
  return doubtful ? 'unclear' : 'lost';
}

// Was eine Ablehnung heißt, nachdem ein früherer Versuch ohne Antwort blieb: Eine neuere Fassung ist dann vermutlich die
// eigene (`probably`), und bei jeder anderen Ablehnung ist weiter offen, ob etwas angelegt ist.
export function toldAfter<K extends string>(
  kind: K | 'conflict' | 'unclear',
  { doubtful }: Attempts,
): K | 'conflict' | 'unclear' | 'probably' {
  if (!doubtful) return kind;
  return kind === 'conflict' ? 'probably' : 'unclear';
}

// Wie ein Speichern ausgehen kann. Eine neue Art gehört hierher, sonst wüsste niemand, was mit der Eingabe ist.
export type SaveResultKind =
  'created' | 'conflict' | 'rejected' | 'valid-from-in-past' | 'signed-out' | 'unclear';

function outcomeOf(kind: SaveResultKind): Save['outcome'] {
  switch (kind) {
    case 'created':
      return 'saved';
    case 'unclear':
      return 'unclear';
    case 'conflict':
    case 'rejected':
    case 'valid-from-in-past':
    case 'signed-out':
      return 'lost';
  }
}

// Der eine Weg, etwas zu speichern. Er merkt sich den Ausgang und sagt danach allen Seiten, die den Stand zeigen, dass er
// sich geändert haben kann.
export async function runSave<T extends { readonly kind: SaveResultKind }>(
  attempts: Attempts,
  save: () => Promise<T>,
): Promise<T> {
  const run: Save = { outcome: 'unclear' };
  running.add(run);
  try {
    const result = await save();
    run.outcome = outcomeOf(result.kind);
    return result;
  } finally {
    if (run.outcome === 'unclear') attempts.doubtful = true;
    if (run.outcome === 'lost') run.outcome = refusedFate(attempts);
    running.delete(run);
    for (const listener of [...afterSave]) listener();
  }
}

// Für alles, was Gespeichertes zeigt: `listener` läuft nach jedem Speichern, gleich wie es ausging.
export function useAfterSave(listener: () => void): void {
  useEffect(() => {
    afterSave.add(listener);
    return () => {
      afterSave.delete(listener);
    };
  }, [listener]);
}
