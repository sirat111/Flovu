import type { Dispatch, SetStateAction } from 'react';

// Eine Ansage oder Meldung unten im Inhaber-Bereich. Die Nummer macht jede zu einem neuen Knoten, damit derselbe Text
// zweimal hintereinander auch zweimal angesagt bzw. gezeigt wird.
export interface Said {
  readonly id: number;
  readonly text: string;
}

export function pushSaid(set: Dispatch<SetStateAction<Said | null>>, text: string): void {
  set((current) => ({ id: (current?.id ?? 0) + 1, text }));
}
