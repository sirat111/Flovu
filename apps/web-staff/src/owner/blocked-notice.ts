import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import type { Said } from './offers-page-hooks';

// Ein Tipp auf einen gesperrten Knopf nennt den Grund auch sichtbar als kurze Meldung unten (Prototyp
// shared/inhaber.js). Angesagt wird der Grund über den Ansage-Weg der Seite (`onBlocked`); die Meldung ist für Vorleser
// ausgeblendet, damit er nur einmal zu hören ist. Seiten, deren Ansagen ohnehin als Meldung erscheinen, brauchen den
// Kontext nicht; ohne ihn zeigt der Knopf nichts zusätzlich.

export const BlockedNoticeContext = createContext<((why: string) => void) | null>(null);

const NONE = () => undefined;

export function useBlockedNotice(): (why: string) => void {
  return useContext(BlockedNoticeContext) ?? NONE;
}

// Eine neue Meldung unten, auch mit demselben Text wie die letzte.
export function showToast(set: Dispatch<SetStateAction<Said | null>>, text: string): void {
  set((current) => ({ id: (current?.id ?? 0) + 1, text }));
}
