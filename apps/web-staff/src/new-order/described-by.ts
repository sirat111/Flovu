// Wert für `aria-describedby` aus den gerade sichtbaren Hinweisen; ohne Hinweis kein Attribut.
export function describedBy(...ids: readonly (string | null)[]): string | undefined {
  const present = ids.filter((id): id is string => id !== null);
  return present.length === 0 ? undefined : present.join(' ');
}
