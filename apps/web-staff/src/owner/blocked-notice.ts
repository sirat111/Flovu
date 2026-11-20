import { createContext, useContext } from 'react';

// Ein Tipp auf einen gesperrten Knopf nennt den Grund auch sichtbar als kurze Meldung unten (Prototyp
// shared/inhaber.js). Angesagt wird der Grund über den Ansage-Weg der Seite (`onBlocked`); die Meldung ist für Vorleser
// ausgeblendet, damit er nur einmal zu hören ist. Seiten, deren Ansagen ohnehin als Meldung erscheinen, brauchen den
// Kontext nicht; ohne ihn zeigt der Knopf nichts zusätzlich.

export const BlockedNoticeContext = createContext<((why: string) => void) | null>(null);

const NONE = () => undefined;

export function useBlockedNotice(): (why: string) => void {
  return useContext(BlockedNoticeContext) ?? NONE;
}
