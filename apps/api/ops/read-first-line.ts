// Eine Zeile von stdin fuer einen Wert, der nicht in die Befehlszeile gehoert: Dort stuende er im Shell-Verlauf, in der
// Ausgabe von pnpm und in der Prozessliste. Gelesen wird nur die erste Zeile; endet die Eingabe ohne Text, ist das
// „keine Angabe" (`undefined`). Die Aufforderung erscheint nur, wenn stdin oder die Ausgabe der Aufforderung ein
// Terminal ist. Kommt nach `MAX_LINE_LENGTH` Zeichen kein Zeilenende, bricht das Lesen ab, statt eine beliebig lange
// Eingabe zu sammeln; der Fehler nennt nichts von ihr.

export const MAX_LINE_LENGTH = 256;

export interface LineInput extends NodeJS.ReadableStream {
  readonly isTTY?: boolean;
}

export async function readFirstLine(
  input: LineInput,
  prompt: { readonly isTTY?: boolean; write(text: string): unknown },
  question: string,
): Promise<string | undefined> {
  // Git Bash meldet bei stdin kein Terminal, bei stderr aber schon; dann fragt der Befehl trotzdem.
  if (input.isTTY === true || prompt.isTTY === true) prompt.write(question);
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of input) {
    pending += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const end = pending.indexOf('\n');
    if (end !== -1) return withoutCarriageReturn(pending.slice(0, end));
    if (pending.length > MAX_LINE_LENGTH) {
      throw new Error(`Eingabe zu lang: kein Zeilenende nach ${MAX_LINE_LENGTH} Zeichen`);
    }
  }
  pending += decoder.decode();
  return pending === '' ? undefined : withoutCarriageReturn(pending);
}

function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}
