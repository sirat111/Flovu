// Stand des Abmeldens aus dem Inhaberbereich: läuft (`pending`) oder ist gescheitert (`failed`), dann bleibt die
// Fläche stehen und sagt es (ADR 0050 Punkt 5).
export type OwnerLeave = 'idle' | 'pending' | 'failed';
