import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { hasContent, type OrderDraft } from './order-draft';

// Eingaben, die während einer Störung offen waren (nur im Arbeitsspeicher, ADR 0042): nach der Rückkehr
// fragt die Seite bei ihnen nach, ob sie schon auf Papier stehen, oder rät bei einer gesperrten erst zur
// Übersicht; wird eine während der Störung abgeschickte Eingabe angelegt, sagt die Bestätigung das.
// Gemerkt wird, solange die App offline oder gestört ist, jede Eingabe mit Inhalt, jede gesperrte und jede
// sendende — je Eingabe mit dem zuletzt gesehenen Stand des Anlegens. Die Marke fällt weg, sobald die
// Eingabe geschlossen oder geleert ist oder nach der Rückkehr ein NEUER Sendeversuch beginnt (Wechsel nach
// „sendet“): dann hat jemand bewusst gehandelt. Eine Anfrage, die schon während der Störung lief und nach der
// Rückkehr noch läuft oder dann angelegt meldet, lässt die Marke stehen. Dieselbe Menge, wenn sich nichts
// ändert.

type SubmissionKind = OrderDraft['submission']['kind'];

export type OutageMarks = ReadonlyMap<string, SubmissionKind>;

export const NO_OUTAGE_MARKS: OutageMarks = new Map<string, SubmissionKind>();

function openDuringOutage(draft: OrderDraft): boolean {
  switch (draft.submission.kind) {
    case 'locked':
    case 'sending':
      return true;
    case 'editing':
      return hasContent(draft);
    case 'created':
      return false;
  }
}

export function nextOutageMarks(
  marks: OutageMarks,
  drafts: readonly OrderDraft[],
  connection: ConnectionStatus,
): OutageMarks {
  const offline = isOffline(connection);
  let next: Map<string, SubmissionKind> | null = null;
  const changing = (): Map<string, SubmissionKind> => {
    next ??= new Map(marks);
    return next;
  };
  for (const [id, seen] of marks) {
    const draft = drafts.find((candidate) => candidate.id === id);
    const kind = draft?.submission.kind;
    if (draft === undefined || kind === undefined) changing().delete(id);
    // Geleert (keine Position, keine Kundenangabe): nichts mehr, das auf Papier stehen könnte.
    else if (kind === 'editing' && !hasContent(draft)) changing().delete(id);
    else if (kind === 'sending' && seen !== 'sending' && !offline) changing().delete(id);
    else if (kind !== seen) changing().set(id, kind);
  }
  if (offline) {
    for (const draft of drafts) {
      if (!marks.has(draft.id) && openDuringOutage(draft)) {
        changing().set(draft.id, draft.submission.kind);
      }
    }
  }
  return next ?? marks;
}

// Erzeugt eine Marke nach der Rückkehr einen sichtbaren Hinweis auf der Seite? Ja an einer gesperrten
// Eingabe und an einer änderbaren mit Inhalt; nicht an einer noch sendenden und nicht an einer angelegten
// (deren Bestätigung sagt etwas anderes). Danach richtet sich die Kurzform der Rückkehr-Ansage.
export function hasVisibleOutageHint(marks: OutageMarks, drafts: readonly OrderDraft[]): boolean {
  return drafts.some(
    (draft) =>
      marks.has(draft.id) &&
      (draft.submission.kind === 'locked' ||
        (draft.submission.kind === 'editing' && hasContent(draft))),
  );
}
