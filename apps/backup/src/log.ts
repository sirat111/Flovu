// Protokoll als eine JSON-Zeile je Meldung. Hinein kommen nur feste Ereignisnamen, Datei- und
// Rollennamen, Zahlen und Gründe aus festen Listen — nie Werte aus der Datenbank, nie Zugangsdaten
// oder Melde-Adressen (Regel 8).

export type LogFields = Readonly<Record<string, string | number | boolean>>;
export type Log = (event: string, fields?: LogFields) => void;

export function jsonLog(write: (line: string) => void, now: () => Date): Log {
  return (event, fields = {}) => {
    write(JSON.stringify({ time: now().toISOString(), event, ...fields }));
  };
}
