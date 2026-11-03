import type { OrderDraft } from './order-draft';

// Testaufbau: eine Position gleich mit Extras oder Notiz, ohne den Weg über das Blatt. So entstehen auch
// Stände, die das Blatt selbst nie hinterlässt (zwei gleiche Positionen, Rand-Leerraum in der Notiz).

function withLine(
  draft: OrderDraft,
  lineId: string,
  change: { readonly note: string } | { readonly option: string },
): OrderDraft {
  if (!draft.lines.some((line) => line.lineId === lineId)) {
    throw new Error(`test setup: keine Position ${lineId}`);
  }
  return {
    ...draft,
    lines: draft.lines.map((line) => {
      if (line.lineId !== lineId) return line;
      return 'note' in change
        ? { ...line, note: change.note }
        : { ...line, optionIds: [...line.optionIds, change.option] };
    }),
  };
}

export function withExtra(draft: OrderDraft, lineId: string, optionId: string): OrderDraft {
  return withLine(draft, lineId, { option: optionId });
}

export function withNote(draft: OrderDraft, lineId: string, note: string): OrderDraft {
  return withLine(draft, lineId, { note });
}
