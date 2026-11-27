// Ausgabe der Betreiber-Skripte. Steht für sich und lädt kein weiteres Paket: Der Packer braucht keine Datenbank und
// soll ihr Paket beim Start nicht laden.

export const write =
  (stream: NodeJS.WriteStream) =>
  (text: string): void => {
    stream.write(`${text}\n`);
  };

// Vor `process.exit` muessen stdout und stderr geleert sein; an Windows-Pipes schreibt Node asynchron. Ergebnis: der
// Fehler, falls das Schreiben bis hierher scheiterte (etwa EPIPE, weil der Leser der Pipe weg ist), sonst `undefined`.
// Wer es nicht braucht, wartet wie bisher nur.
export function flush(stream: NodeJS.WritableStream): Promise<Error | undefined> {
  return new Promise((resolve) => {
    stream.write('', (error) => {
      resolve(error ?? undefined);
    });
  });
}
