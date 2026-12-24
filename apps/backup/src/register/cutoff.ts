// Zeitgrenze für das Holen des Löschregisters nach einem Einbruch (ADR 0066 Abschnitt 7, Nachtrag 2026-12-24).
const UTC_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * Der Zeitpunkt, nur als UTC auf die Sekunde (`JJJJ-MM-TTThh:mm:ssZ`) und nie in der Zukunft: Jede andere Form ließe
 * offen, welche Zeitzone gemeint ist, und eine Grenze in der Zukunft schlösse nichts aus. Sonst `undefined`.
 */
export function parseCutoff(text: string, now: Date): Date | undefined {
  if (!UTC_SECONDS.test(text)) return undefined;
  const at = new Date(text);
  // Ein Datum wie der 30. Februar rollt womöglich weiter; der Rückweg muss denselben Text ergeben.
  if (Number.isNaN(at.getTime()) || at.toISOString() !== text.replace('Z', '.000Z'))
    return undefined;
  return at.getTime() > now.getTime() ? undefined : at;
}
